#!/usr/bin/env python3
"""Import LinkedIn connections from LinkedIn's official data export.

Input is Connections.csv from LinkedIn > Settings & Privacy > Data privacy >
Get a copy of your data. Nothing here visits or automates linkedin.com.

Each connection is matched to the CRM in this order:
  1. profile URL equals a person's LinkedIn URL         -> match_method 'url'
  2. full name equals a person at a firm whose name
     matches the connection's company                    -> 'name_company'
  3. company matches a folder firm (person not on file)  -> 'company', or
     'company_fuzzy' when only the core name matches ('Acanthus Capital' ~ 'Acanthus')
  4. otherwise, if the company/title looks like a GP,
     a LinkedIn-only firm and person are created         -> 'new_firm'
Step 4 asks Claude to classify company + title only (no names, URLs or emails),
and caches answers in a local JSON file so re-runs cost nothing.

People and firms from OneDrive folders are never edited. LinkedIn-only firms are
hidden from clients. Re-run this after ingest/load.py, which rebuilds people.

Usage:
  python3 ingest/linkedin.py Connections.csv --dry-run --report report.csv
  python3 ingest/linkedin.py Connections.csv

Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and GP_ANTHROPIC_API_KEY (or
ANTHROPIC_API_KEY) unless --no-ai is given.
"""
import argparse
import csv
import datetime as dt
import io
import json
import os
import re
import sys
import unicodedata
from typing import Literal

BATCH = 500
MODEL = "claude-opus-5-5"

# Words dropped when comparing firm names: legal forms and generic filler.
NAME_STOP = {"llc", "lp", "llp", "inc", "ltd", "limited", "plc", "co", "corp", "corporation",
             "gmbh", "ag", "sa", "sarl", "bv", "the", "and", "management", "advisors", "advisers",
             "group", "holdings", "company", "fund", "funds", "mgmt"}
GP_COMPANY_RE = re.compile(r"\b(capital|partners|ventures?|equity|investments?|investors|growth|"
                           r"vc|pe|holdings|fund|asset management|private markets)\b", re.I)
GP_TITLE_RE = re.compile(r"\b(general partner|managing partner|partner|managing director|principal|"
                         r"founder|co-founder|cio|chief investment|investment|vice president|vp|"
                         r"associate|operating partner|venture)\b", re.I)


# ---------- parsing and normalizing ----------

def read_connections(path):
    """Rows of Connections.csv. LinkedIn puts a few 'Notes' lines above the header."""
    with open(path, encoding="utf-8-sig", newline="") as f:
        text = f.read()
    lines = text.splitlines()
    start = next((i for i, l in enumerate(lines) if l.lower().startswith("first name,")), None)
    if start is None:
        sys.exit("No 'First Name,...' header found: is this LinkedIn's Connections.csv?")
    return list(csv.DictReader(io.StringIO("\n".join(lines[start:]))))


def norm_url(url):
    m = re.search(r"linkedin\.com/in/([^/?#\s]+)", url or "", re.I)
    if not m:
        return None
    from urllib.parse import unquote
    return "https://www.linkedin.com/in/" + unquote(m.group(1)).lower().rstrip("/")


def fold(s):
    s = unicodedata.normalize("NFKD", s or "")
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    return re.sub(r"[^a-z0-9 ]+", " ", s.replace("&", " and "))


def name_key(company):
    """'Trivara Capital Partners, LLC' -> 'trivara capital partners'."""
    words = [w for w in fold(company).split() if w not in NAME_STOP]
    return " ".join(words)


def core_key(company):
    """Name without generic investment words, for looser matching: 'trivara'."""
    generic = {"capital", "partners", "ventures", "venture", "equity", "investments", "investment",
               "private", "growth", "vc", "pe", "investors", "fund"}
    return " ".join(w for w in name_key(company).split() if w not in generic)


def name_variants(firm):
    """A firm's name, its folder name, and each with and without a parenthetical:
    'Expedition HoldCo (Expedition Holdings)' -> also 'Expedition HoldCo', 'Expedition Holdings'."""
    out = set()
    for n in (firm.get("name"), os.path.basename(firm.get("folder_path") or "")):
        n = (n or "").strip()
        out.add(n)
        out.add(re.sub(r"\([^)]*\)", " ", n))
        out.update(re.findall(r"\(([^)]*)\)", n))
    return {n.strip() for n in out if n.strip()}


def person_key(name):
    words = fold(name).split()
    return (words[0], words[-1]) if len(words) >= 2 else None


def parse_date(s):
    for fmt in ("%d %b %Y", "%Y-%m-%d", "%m/%d/%y", "%m/%d/%Y"):
        try:
            return dt.datetime.strptime((s or "").strip(), fmt).date().isoformat()
        except ValueError:
            pass
    return None


# ---------- matching ----------

class Index:
    def __init__(self, firms, people):
        self.firms = {f["id"]: f for f in firms}
        self.by_url = {}
        self.by_firm_person = {}
        for p in people:
            u = norm_url(p.get("linkedin_url"))
            if u:
                self.by_url.setdefault(u, p)
            k = person_key(p.get("name"))
            if k:
                self.by_firm_person.setdefault((p["firm_id"], k), p)
        self.by_name, self.by_core = {}, {}
        for f in firms:
            for k in {name_key(v) for v in name_variants(f)}:
                if k:
                    self.by_name.setdefault(k, []).append(f["id"])
            c = core_key(f["name"])
            if len(c) >= 4:  # very short cores ('ab') match too much
                self.by_core.setdefault(c, []).append(f["id"])

    def firms_for_company(self, company):
        k = name_key(company)
        if not k:
            return [], None
        hits = self.by_name.get(k)
        if hits:
            return hits, "company"
        # Looser: same core name, and one side is the bare name ('Acanthus' vs
        # 'Acanthus Capital'). 'Level Ventures' vs 'Level Capital Partners' is not matched.
        c = core_key(company)
        hits = set(self.by_core.get(c, [])) if len(c) >= 4 else set()
        if len(hits) == 1:
            fid = next(iter(hits))
            if k == c or any(name_key(v) == core_key(v) for v in name_variants(self.firms[fid])):
                return [fid], "company_fuzzy"
        return [], None

    def match(self, conn):
        p = self.by_url.get(conn["profile_url"])
        if p:
            return "url", p["firm_id"], p["id"]
        firm_ids, how = self.firms_for_company(conn["company"])
        pk = person_key(f"{conn['first_name']} {conn['last_name']}")
        for fid in firm_ids:
            p = self.by_firm_person.get((fid, pk)) if pk else None
            if p:
                return "name_company", fid, p["id"]
        if firm_ids:
            return how, firm_ids[0], None
        return None, None, None


def looks_gp_like(company, position):
    return bool(GP_COMPANY_RE.search(company or "")) or bool(
        company and GP_TITLE_RE.search(position or "") and re.search(r"\b(partner|principal|managing director|general partner|investment)\b", position or "", re.I))


# ---------- classification ----------

def classify(pairs, cache_path, use_ai):
    """{(company, position): 'PE'|'VC'|'other_gp'|'not_gp'}; only company and title leave the machine."""
    cache = {}
    if os.path.exists(cache_path):
        with open(cache_path) as f:
            cache = {tuple(json.loads(k)): v for k, v in json.load(f).items()}
    todo = [p for p in dict.fromkeys(pairs) if p not in cache]
    if todo and use_ai:
        import anthropic
        from pydantic import BaseModel

        class Item(BaseModel):
            i: int
            label: Literal["PE", "VC", "other_gp", "not_gp"]

        class Out(BaseModel):
            items: list[Item]

        client = anthropic.Anthropic(api_key=os.environ.get("GP_ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_API_KEY"))
        system = ("You label LinkedIn connections for an investment adviser who tracks GPs (fund managers). "
                  "For each company + job title, answer: PE (works at a private equity / buyout / growth equity "
                  "fund manager), VC (works at a venture capital fund manager), other_gp (works at another "
                  "private-markets fund manager: private credit, real estate, infrastructure, search fund, "
                  "independent sponsor), or not_gp (anything else: LPs, family offices, banks, placement agents, "
                  "law firms, consultants, operating companies, portfolio companies, students). "
                  "If unsure, answer not_gp.")
        for start in range(0, len(todo), 100):
            chunk = todo[start:start + 100]
            listing = "\n".join(f"{i}. company: {c} | title: {t}" for i, (c, t) in enumerate(chunk))
            resp = client.beta.messages.parse(
                model=MODEL, max_tokens=16000, system=system,
                output_config={"effort": "low"},
                betas=["server-side-fallback-2026-07-01"], fallbacks="default",
                messages=[{"role": "user", "content": listing}], output_format=Out)
            if resp.stop_reason != "end_turn" or resp.parsed_output is None:
                print(f"  classification batch {start} stopped: {resp.stop_reason}; left unclassified")
                continue
            for it in resp.parsed_output.items:
                if 0 <= it.i < len(chunk):
                    cache[chunk[it.i]] = it.label
            print(f"  classified {min(start + 100, len(todo))}/{len(todo)}")
        with open(cache_path, "w") as f:
            json.dump({json.dumps(list(k)): v for k, v in cache.items()}, f)
    return cache


# ---------- main ----------

def fetch_all(sb, table, cols):
    out, i = [], 0
    while True:
        rows = sb.table(table).select(cols).range(i, i + 999).execute().data
        out += rows
        if len(rows) < 1000:
            return out
        i += 1000


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("csv")
    ap.add_argument("--dry-run", action="store_true", help="match and report only; write nothing to Supabase")
    ap.add_argument("--report", help="write a CSV of every connection and how it matched")
    ap.add_argument("--no-ai", action="store_true", help="skip Claude; unmatched connections are not added")
    ap.add_argument("--cache", default="linkedin_classify_cache.json")
    ap.add_argument("--follows", help="Company Follows.csv from the same export: a followed company counts as GP-like")
    args = ap.parse_args()

    from supabase import create_client
    sb = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"])

    rows = read_connections(args.csv)
    conns, seen = [], set()
    for r in rows:
        url = norm_url(r.get("URL"))
        if not url or url in seen:
            continue
        seen.add(url)
        conns.append({"profile_url": url, "first_name": (r.get("First Name") or "").strip() or None,
                      "last_name": (r.get("Last Name") or "").strip() or None,
                      "email": (r.get("Email Address") or "").strip() or None,
                      "company": (r.get("Company") or "").strip() or None,
                      "position": (r.get("Position") or "").strip() or None,
                      "connected_on": parse_date(r.get("Connected On"))})
    print(f"{len(rows)} rows, {len(conns)} unique connections")

    firms = fetch_all(sb, "firms", "id,name,folder_path")
    people = fetch_all(sb, "people", "id,firm_id,name,linkedin_url")
    idx = Index(firms, people)

    for c in conns:
        c["match_method"], c["firm_id"], c["person_id"] = idx.match(
            {**c, "company": c["company"] or "", "first_name": c["first_name"] or "", "last_name": c["last_name"] or ""})
        c["gp_class"] = None

    followed = set()
    if args.follows:
        with open(args.follows, encoding="utf-8-sig", newline="") as f:
            followed = {name_key(r.get("Organization")) for r in csv.DictReader(f)} - {""}
    unmatched = [c for c in conns if not c["match_method"] and c["company"]
                 and (looks_gp_like(c["company"], c["position"]) or name_key(c["company"]) in followed)]
    labels = classify([(c["company"], c["position"] or "") for c in unmatched], args.cache, not args.no_ai)
    for c in unmatched:
        c["gp_class"] = labels.get((c["company"], c["position"] or ""))
    new_gp = [c for c in unmatched if c["gp_class"] in ("PE", "VC", "other_gp")]
    for c in new_gp:
        c["match_method"] = "new_firm"

    counts = {}
    for c in conns:
        counts[c["match_method"] or "not_gp_or_unmatched"] = counts.get(c["match_method"] or "not_gp_or_unmatched", 0) + 1
    print("matches:", json.dumps(counts))
    print(f"new LinkedIn-only firms: {len({name_key(c['company']) for c in new_gp})}")

    if args.report:
        names = {f["id"]: f["name"] for f in firms}
        with open(args.report, "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["first_name", "last_name", "company", "position", "connected_on",
                        "match_method", "matched_firm", "gp_class", "profile_url"])
            for c in conns:
                w.writerow([c["first_name"], c["last_name"], c["company"], c["position"], c["connected_on"],
                            c["match_method"], names.get(c["firm_id"], c["company"] if c["match_method"] == "new_firm" else ""),
                            c["gp_class"], c["profile_url"]])
        print(f"report: {args.report}")

    if args.dry_run:
        return

    # LinkedIn-only firms: one per normalized company name; hidden from clients.
    new_firms = {}
    for c in new_gp:
        k = name_key(c["company"])
        new_firms.setdefault(k, {"name": c["company"], "name_key": k, "source": "linkedin",
                                 "gp_type": c["gp_class"] if c["gp_class"] in ("PE", "VC") else None,
                                 "hidden_from_clients": True})
    firm_id_by_key = {}
    rows = list(new_firms.values())
    for i in range(0, len(rows), BATCH):
        res = sb.table("firms").upsert(rows[i:i + BATCH], on_conflict="name_key").execute()
        firm_id_by_key.update({r["name_key"]: r["id"] for r in res.data})

    # People at LinkedIn-only firms (folder firms' people are left to load.py).
    existing = {norm_url(p["linkedin_url"]) for p in fetch_all(sb, "people", "linkedin_url")}
    new_people = []
    for c in new_gp:
        c["firm_id"] = firm_id_by_key[name_key(c["company"])]
        if c["profile_url"] not in existing:
            new_people.append({"firm_id": c["firm_id"], "linkedin_url": c["profile_url"], "role": c["position"],
                               "name": " ".join(x for x in (c["first_name"], c["last_name"]) if x) or None})
    for i in range(0, len(new_people), BATCH):
        sb.table("people").upsert(new_people[i:i + BATCH], on_conflict="firm_id,linkedin_url").execute()
    pid = {(p["firm_id"], norm_url(p["linkedin_url"])): p["id"]
           for p in fetch_all(sb, "people", "id,firm_id,linkedin_url") if p["linkedin_url"]}
    for c in new_gp:
        c["person_id"] = pid.get((c["firm_id"], c["profile_url"]))

    for i in range(0, len(conns), BATCH):
        sb.table("linkedin_connections").upsert(
            [{**c, "imported_at": dt.datetime.now(dt.timezone.utc).isoformat()} for c in conns[i:i + BATCH]],
            on_conflict="profile_url").execute()
    print(f"saved {len(conns)} connections, {len(new_firms)} LinkedIn-only firms, {len(new_people)} new people")


if __name__ == "__main__":
    main()
