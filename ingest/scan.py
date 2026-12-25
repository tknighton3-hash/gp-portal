#!/usr/bin/env python3
"""Phase 1 scan: read the PE and VC Prelim DD folders and build a SQLite snapshot.

Read-only. No AI. Extracts:
  - one firm per GP folder (PE or VC, pre-firm if the name is in parentheses)
  - every file as a document, flagged NDA if any folder in its path is named 'NDA'
  - LinkedIn profile links from Word notes (people)
  - dated meeting entries from Word notes (e.g. '8-13-24 Zoom with ...')
  - saved update emails (.eml) as interactions with sender, date and subject

Also stores the full text of each note and email (table `texts`) for the AI step.

Usage: python3 scan.py <onedrive_root> <out.sqlite>
"""
import datetime as dt
import email
import email.policy
import email.utils
import os
import re
import sqlite3
import sys
import zipfile
from html import unescape

TOP_FOLDERS = {"PE Prelim DD": "PE", "VC Prelim DD": "VC"}
SKIP_FILES = {".ds_store", "desktop.ini"}

LINKEDIN_RE = re.compile(r"https?://(?:[a-z]{2,3}\.)?linkedin\.com/in/[A-Za-z0-9\-_%]+/?", re.I)
# Lines that start a meeting entry: '8-13-24 Zoom with Matt Morris', '11/10/26 Meeting in Munich'
MEETING_RE = re.compile(r"^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})\s+(.{3,200})$")
NDA_FOLDER_RE = re.compile(r"(^|[^a-z0-9])nda([^a-z0-9]|$)", re.I)
NOTES_FOLDER_RE = re.compile(r"(^|[^a-z])notes?([^a-z]|$)", re.I)
MEETING_WORDS = re.compile(r"\b(zoom|call|meeting|met|coffee|lunch|dinner|teams|breakfast|drinks|chat|visit)\b", re.I)

SCHEMA = """
create table firms (id integer primary key, folder_path text unique, name text, gp_type text,
  is_pre_firm integer, n_files integer, n_nda_files integer, has_nda_folder integer,
  last_activity text);
create table people (id integer primary key, firm_id integer, linkedin_url text, context_line text);
create table documents (id integer primary key, firm_id integer, path text unique, file_name text,
  ext text, size_bytes integer, modified_at text, is_nda integer, is_internal_note integer);
create table interactions (id integer primary key, firm_id integer, kind text, occurred_on text,
  title text, sender text, source_path text);
create table texts (firm_id integer, path text, kind text, text text);
create table errors (path text, error text);
"""


def docx_lines(path):
    with zipfile.ZipFile(path) as z:
        xml = z.read("word/document.xml").decode("utf8", "replace")
    # Hyperlink targets live in the relationships file, not the visible text.
    rels = ""
    try:
        with zipfile.ZipFile(path) as z:
            rels = z.read("word/_rels/document.xml.rels").decode("utf8", "replace")
    except KeyError:
        pass
    xml = xml.replace("</w:p>", "\n")
    xml = re.sub(r"<w:tab/>", " ", xml)
    text = unescape(re.sub(r"<[^>]+>", "", xml))
    lines = [l.strip() for l in text.split("\n") if l.strip()]
    return lines, unescape(rels)


def parse_date(m, d, y):
    y = int(y)
    if y < 100:
        y += 2000
    try:
        return dt.date(y, int(m), int(d)).isoformat()
    except ValueError:
        return None


def eml_body(msg):
    """Plain-text body of an email, falling back to stripped HTML."""
    part = msg.get_body(preferencelist=("plain", "html"))
    if part is None:
        return ""
    try:
        body = part.get_content()
    except (LookupError, UnicodeError):
        body = part.get_payload(decode=True).decode("utf8", "replace")
    if part.get_content_type() == "text/html":
        body = re.sub(r"(?is)<(script|style).*?</\1>", " ", body)
        body = unescape(re.sub(r"<[^>]+>", " ", body))
    return re.sub(r"[ \t]+", " ", re.sub(r"\n\s*\n+", "\n\n", body)).strip()


def parse_eml(path):
    with open(path, "rb") as f:
        msg = email.message_from_binary_file(f, policy=email.policy.default)
    date = None
    if msg["date"]:
        try:
            date = email.utils.parsedate_to_datetime(str(msg["date"])).date().isoformat()
        except (TypeError, ValueError):
            pass
    sender = str(msg["from"] or "")
    name, _addr = email.utils.parseaddr(sender)
    return date, str(msg["subject"] or "").strip(), name or sender, eml_body(msg)


def main(root, out):
    if os.path.exists(out):
        os.remove(out)
    db = sqlite3.connect(out)
    db.executescript(SCHEMA)

    for top, gp_type in TOP_FOLDERS.items():
        top_path = os.path.join(root, top)
        for gp in sorted(os.listdir(top_path)):
            gp_path = os.path.join(top_path, gp)
            if not os.path.isdir(gp_path):
                continue
            name = gp.strip()
            pre_firm = name.startswith("(") and name.endswith(")")
            cur = db.execute(
                "insert into firms (folder_path, name, gp_type, is_pre_firm) values (?,?,?,?)",
                (f"{top}/{gp}", name.strip("()").strip(), gp_type, int(pre_firm)),
            )
            firm_id = cur.lastrowid
            seen_linkedin = set()
            dates = []

            for dirpath, dirnames, filenames in os.walk(gp_path):
                dirnames[:] = [d for d in dirnames if not d.startswith(".")]
                rel_dir = os.path.relpath(dirpath, root)
                parts = [p.lower() for p in os.path.relpath(dirpath, gp_path).split(os.sep)]
                # Any folder below the GP folder whose name has the word NDA in it:
                # "NDA", "Dataroom (NDA)", "NDA-Clyde". Same rule as portal/lib/sync/parse.ts.
                is_nda = any(NDA_FOLDER_RE.search(p) for p in parts if p != ".")
                depth = 0 if dirpath == gp_path else len(parts)
                for fn in filenames:
                    if fn.lower() in SKIP_FILES or fn.startswith("~$"):
                        continue
                    fpath = os.path.join(dirpath, fn)
                    rel = os.path.join(rel_dir, fn)
                    ext = os.path.splitext(fn)[1].lower().lstrip(".")
                    try:
                        st = os.stat(fpath)
                    except OSError as e:
                        db.execute("insert into errors values (?,?)", (rel, str(e)))
                        continue
                    mtime = dt.datetime.fromtimestamp(st.st_mtime).isoformat(timespec="seconds")
                    # Trey's own note: a Word file at the top of the GP folder, or in a notes
                    # folder such as "2026 Notes", outside NDA. Same rule as parse.ts.
                    in_notes = depth > 0 and all(NOTES_FOLDER_RE.search(p) for p in parts)
                    internal = int(ext == "docx" and (depth == 0 or in_notes) and not is_nda)
                    db.execute(
                        "insert into documents (firm_id, path, file_name, ext, size_bytes, modified_at, is_nda, is_internal_note)"
                        " values (?,?,?,?,?,?,?,?)",
                        (firm_id, rel, fn, ext, st.st_size, mtime, int(is_nda), internal),
                    )
                    try:
                        if internal:
                            lines, rels = docx_lines(fpath)
                            db.execute("insert into texts values (?,?,?,?)",
                                       (firm_id, rel, "note", "\n".join(lines)))
                            for i, line in enumerate(lines):
                                for url in LINKEDIN_RE.findall(line):
                                    key = url.lower().rstrip("/")
                                    if key in seen_linkedin:
                                        continue
                                    seen_linkedin.add(key)
                                    ctx = lines[i + 1] if i + 1 < len(lines) else ""
                                    db.execute(
                                        "insert into people (firm_id, linkedin_url, context_line) values (?,?,?)",
                                        (firm_id, url.rstrip("/"), ctx[:300]),
                                    )
                                m = MEETING_RE.match(line)
                                if m and MEETING_WORDS.search(m.group(4)):
                                    d = parse_date(*m.group(1, 2, 3))
                                    if d:
                                        dates.append(d)
                                        db.execute(
                                            "insert into interactions (firm_id, kind, occurred_on, title, source_path) values (?,?,?,?,?)",
                                            (firm_id, "meeting", d, m.group(4)[:200], rel),
                                        )
                            for url in LINKEDIN_RE.findall(rels):
                                key = url.lower().rstrip("/")
                                if key not in seen_linkedin:
                                    seen_linkedin.add(key)
                                    db.execute(
                                        "insert into people (firm_id, linkedin_url, context_line) values (?,?,?)",
                                        (firm_id, url.rstrip("/"), ""),
                                    )
                        elif ext == "eml":
                            d, subject, sender, body = parse_eml(fpath)
                            db.execute("insert into texts values (?,?,?,?)",
                                       (firm_id, rel, "email",
                                        f"From: {sender}\nDate: {d}\nSubject: {subject}\n\n{body}"))
                            if d:
                                dates.append(d)
                            db.execute(
                                "insert into interactions (firm_id, kind, occurred_on, title, sender, source_path) values (?,?,?,?,?,?)",
                                (firm_id, "email_update", d, subject[:200], sender[:200], rel),
                            )
                    except Exception as e:  # keep going; log and move on
                        db.execute("insert into errors values (?,?)", (rel, f"{type(e).__name__}: {e}"))

            db.execute(
                """update firms set
                     n_files = (select count(*) from documents where firm_id = ?),
                     n_nda_files = (select count(*) from documents where firm_id = ? and is_nda = 1),
                     has_nda_folder = (select count(*) > 0 from documents where firm_id = ? and is_nda = 1),
                     last_activity = ?
                   where id = ?""",
                (firm_id, firm_id, firm_id, max(dates) if dates else None, firm_id),
            )
        db.commit()
    db.close()


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
