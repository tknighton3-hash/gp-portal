#!/usr/bin/env python3
"""Load the SQLite snapshot (scan.py + extract.py) into Supabase.

Firms are matched on their folder path and documents on their file path, so
re-running updates records instead of duplicating them. People, funds, deals
and interactions for each loaded firm are replaced with the latest version.
Fields Trey sets by hand (summary_client, hidden_from_clients, linkedin_url,
and any firm field he edited in the portal admin) are never overwritten, and
people he added or edited in the admin are kept.

Usage: python3 load.py gp.sqlite [--only-extracted]

Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
"""
import argparse
import json
import os
import re
import sqlite3

from supabase import create_client

BATCH = 500


def chunks(rows, n=BATCH):
    for i in range(0, len(rows), n):
        yield rows[i:i + n]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("db")
    ap.add_argument("--only-extracted", action="store_true",
                    help="load only firms that have a successful AI extraction")
    args = ap.parse_args()

    sb = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"])
    db = sqlite3.connect(args.db)
    db.row_factory = sqlite3.Row
    has_ex = db.execute("select 1 from sqlite_master where name = 'extractions'").fetchone()
    ex = {}
    if has_ex:
        ex = {r["firm_id"]: json.loads(r["data"]) for r in
              db.execute("select firm_id, data from extractions where error is null")}

    firms = db.execute("select * from firms order by id").fetchall()
    if args.only_extracted:
        firms = [f for f in firms if f["id"] in ex]
    print(f"loading {len(firms)} firms")

    # 1. Firms
    firm_rows = []
    for f in firms:
        e = ex.get(f["id"], {})
        row = {"folder_path": f["folder_path"], "name": e.get("firm_name") or f["name"],
               "gp_type": f["gp_type"], "is_pre_firm": bool(f["is_pre_firm"])}
        if e:
            row.update(strategy=e.get("strategy"), sectors=e.get("sectors") or None,
                       stage=e.get("stage"), geography=e.get("geography"), website=e.get("website"),
                       summary_internal=e.get("summary_internal"),
                       summary_client_draft=e.get("summary_client_draft"))
        firm_rows.append(row)
    # Fields Trey edited in the portal admin are left as he set them.
    edited = {}
    paths = [r["folder_path"] for r in firm_rows]
    for batch in chunks(paths, 200):
        res = sb.table("firms").select("folder_path, edited_fields").in_("folder_path", batch).execute()
        edited.update({r["folder_path"]: set(r.get("edited_fields") or []) for r in res.data if r.get("edited_fields")})
    plain = [r for r in firm_rows if r["folder_path"] not in edited]
    remote_id = {}
    for batch in chunks(plain):
        res = sb.table("firms").upsert(batch, on_conflict="folder_path").execute()
        remote_id.update({r["folder_path"]: r["id"] for r in res.data})
    # Edited firms one at a time: a batch upsert would null out the left-out fields.
    for r in firm_rows:
        keep = edited.get(r["folder_path"])
        if keep:
            row = {k: v for k, v in r.items() if k not in keep}
            res = sb.table("firms").upsert(row, on_conflict="folder_path").execute()
            remote_id[r["folder_path"]] = res.data[0]["id"]
    if edited:
        print(f"  kept hand edits on {len(edited)} firms")
    fid = {f["id"]: remote_id[f["folder_path"]] for f in firms}
    ids = list(fid.values())

    # 2. Replace child records for these firms. People Trey added or edited in
    #    the portal admin (manual = true) are kept, and extracted people that
    #    match one of them by LinkedIn URL or name are skipped.
    manual = {}
    for batch in chunks(ids, 200):
        res = sb.table("people").select("firm_id, name, linkedin_url").eq("manual", True).in_("firm_id", batch).execute()
        for r in res.data:
            keys = manual.setdefault(r["firm_id"], set())
            if r.get("linkedin_url"):
                keys.add(r["linkedin_url"].rstrip("/").lower())
            if r.get("name"):
                keys.add(("name", r["name"].lower()))
    for batch in chunks(ids, 200):
        sb.table("people").delete().in_("firm_id", batch).eq("manual", False).execute()
    for table in ("funds", "deals", "interactions"):
        for batch in chunks(ids, 200):
            sb.table(table).delete().in_("firm_id", batch).execute()

    people, funds, deals = [], [], []
    for f in firms:
        rid, e = fid[f["id"]], ex.get(f["id"], {})
        seen = set(manual.get(rid, set()))
        for p in e.get("people", []):
            url = (p.get("linkedin_url") or "").rstrip("/") or None
            key = url.lower() if url else ("name", p["name"].lower())
            if key in seen or ("name", p["name"].lower()) in seen:
                continue
            seen.add(key)
            seen.add(("name", p["name"].lower()))
            people.append({"firm_id": rid, "name": p["name"], "role": p.get("role"),
                           "linkedin_url": url, "bio": p.get("bio")})
        # LinkedIn links found by the scan that the AI step did not attach to a name
        for r in db.execute("select linkedin_url, context_line from people where firm_id = ?", (f["id"],)):
            url = r["linkedin_url"].rstrip("/")
            if url.lower() not in seen:
                seen.add(url.lower())
                people.append({"firm_id": rid, "name": None, "role": None,
                               "linkedin_url": url, "bio": r["context_line"] or None})
        names = set()
        for fu in e.get("funds", []):
            if fu["name"].lower() in names:
                continue
            names.add(fu["name"].lower())
            fu = dict(fu)
            for k in ("first_close", "final_close"):  # the model sometimes puts prose here
                if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", fu.get(k) or ""):
                    fu[k] = None
            if "target_size_usd_m" in fu:  # records extracted before ranges were split
                v = fu.pop("target_size_usd_m")
                fu.setdefault("target_size_low_usd_m", v)
                fu.setdefault("target_size_high_usd_m", v)
            funds.append({"firm_id": rid, **fu})
        deal_keys = set()
        for d in e.get("deals", []):
            key = ((d.get("project_name") or "").lower(), (d.get("company") or "").lower())
            if key in deal_keys:
                continue
            deal_keys.add(key)
            deals.append({"firm_id": rid, **d})

    inter = [{"firm_id": fid[r["firm_id"]], "kind": r["kind"], "occurred_on": r["occurred_on"],
              "title": r["title"], "sender": r["sender"], "source_path": r["source_path"]}
             for r in db.execute("select * from interactions") if r["firm_id"] in fid]

    docs = [{"firm_id": fid[r["firm_id"]], "path": r["path"], "file_name": r["file_name"],
             "ext": r["ext"], "size_bytes": r["size_bytes"], "modified_at": r["modified_at"],
             "is_nda": bool(r["is_nda"]), "is_internal_note": bool(r["is_internal_note"])}
            for r in db.execute("select * from documents") if r["firm_id"] in fid]

    for table, rows, conflict in (("people", people, None), ("funds", funds, None), ("deals", deals, None),
                                  ("interactions", inter, None), ("documents", docs, "path")):
        for batch in chunks(rows):
            q = sb.table(table)
            (q.upsert(batch, on_conflict=conflict) if conflict else q.insert(batch)).execute()
        print(f"  {table}: {len(rows)}")


if __name__ == "__main__":
    main()
