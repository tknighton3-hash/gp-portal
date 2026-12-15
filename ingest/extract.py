#!/usr/bin/env python3
"""Phase 1 AI step: turn each GP's notes and emails into structured records.

Reads the SQLite snapshot from scan.py, sends each firm's note and email text
to Claude, and stores the validated result in an `extractions` table in the
same file. Firms already extracted are skipped, so the script can be re-run.

Usage:
  python3 extract.py gp.sqlite --limit 50            # test on a sample
  python3 extract.py gp.sqlite                       # every firm
  python3 extract.py gp.sqlite --firm "Trivara"      # one firm, re-extracted

Needs ANTHROPIC_API_KEY (or an `ant auth login` profile).
"""
import argparse
import json
import os
import random
import re
import sqlite3
import sys
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Literal, Optional

import anthropic
from pydantic import BaseModel, Field

MODEL = "claude-opus-5-5"
# Opus 5.5 pricing, USD per million tokens, for the cost estimate only.
PRICE_IN, PRICE_OUT = 4.00, 20.00
# A firm's text above this many characters is sent in full but flagged, so very
# large folders can be checked by hand.
LARGE_INPUT_CHARS = 400_000


class Person(BaseModel):
    name: str
    role: Optional[str] = Field(None, description="Title or role at the firm, e.g. Managing Partner")
    linkedin_url: Optional[str] = Field(None, description="Only a URL that appears in the source text")
    bio: Optional[str] = Field(None, description="One or two lines: prior firms, years, background")


class Fund(BaseModel):
    name: str = Field(description="e.g. 'Fund II' or the fund's full name")
    target_size_low_usd_m: Optional[float] = Field(
        None, description="Target size in USD millions, only if the text ties it to this exact fund. "
                          "For a range like '$200-250mm' this is the low end; for a single number, that number")
    target_size_high_usd_m: Optional[float] = Field(
        None, description="High end of the target range in USD millions; same as the low value for a single number")
    size_quote: str = Field(
        description="The exact words from the source that state this fund's size, copied verbatim; "
                        "empty if no size is given")
    vintage: Optional[int] = None
    status: Optional[Literal["pre-marketing", "raising", "first close", "final close", "closed", "unknown"]] = None
    # Required plain strings (empty = unknown) keep the schema under the API's limit on optional fields.
    first_close: str = Field(description="YYYY-MM-DD if stated, else empty")
    final_close: str = Field(description="YYYY-MM-DD if stated, else empty")


class Deal(BaseModel):
    project_name: Optional[str] = Field(None, description="Code name, e.g. 'Project Zeus'")
    company: Optional[str] = None
    sector: Optional[str] = None
    ev_usd_m: Optional[float] = Field(None, description="Enterprise value in USD millions if stated")
    status: Optional[str] = Field(None, description="e.g. 'under LOI', 'closed', 'raising co-invest'")


class FirmExtraction(BaseModel):
    firm_name: str = Field(description="The firm's proper name")
    strategy: Optional[str] = Field(None, description="One line, e.g. 'Lower mid-market B2B software buyouts'")
    sectors: list[str] = Field(default_factory=list)
    geography: Optional[str] = None
    stage: Optional[Literal["pre-firm", "emerging", "established"]] = Field(
        None, description="pre-firm: independent sponsor or spin-out with no fund yet; emerging: Fund I-III; established: beyond")
    website: Optional[str] = Field(None, description="Only a URL that appears in the source text")
    people: list[Person] = Field(default_factory=list)
    funds: list[Fund] = Field(default_factory=list)
    deals: list[Deal] = Field(default_factory=list)
    summary_internal: str = Field(description="3-5 sentences for Trey: who they are, track record, his view, open follow-ups")
    summary_client_draft: str = Field(
        description="2-4 neutral sentences suitable for paying clients: who they are, strategy, what they are raising. "
                    "No personal opinions, no gossip, nothing about how Trey met them.")


SYSTEM = """You extract structured CRM records about private equity and venture capital GPs (fund managers) \
from an investment adviser's own meeting notes and the update emails GPs sent him.

Rules:
- Use only facts stated in the source text. Leave a field empty rather than guess.
- Copy URLs exactly as they appear. Never construct a LinkedIn or website URL.
- Notes are informal shorthand (e.g. "$15mm rev", "indy sponsor", "FKA"). Interpret them, but do not invent numbers.
- A fund size must be stated for that specific fund. Do not carry a number over from another fund, \
a prior firm, a hard cap, a company's revenue or funding, or an equity check. Quote the words in size_quote.
- For a size range, fill both the low and the high value; never average or pick one end.
- When sources disagree, prefer the most recent dated source.
- The client summary will be shown to the adviser's paying clients: keep it factual and neutral."""


def build_prompt(firm, texts, files):
    parts = [
        f"GP folder: {firm['folder_path']}",
        f"Type: {firm['gp_type']}" + (" (folder named after a person; may be pre-firm)" if firm["is_pre_firm"] else ""),
        "",
        "Other files in the folder (names only, contents not included):",
        *([f"- {f}" for f in files] or ["- none"]),
    ]
    for path, kind, text in texts:
        parts += ["", f"=== {kind.upper()}: {path} ===", text]
    return "\n".join(parts)


def extract_one(client, firm, texts, files):
    prompt = build_prompt(firm, texts, files)
    response = client.beta.messages.parse(
        model=MODEL,
        max_tokens=16000,
        system=SYSTEM,
        output_config={"effort": "low"},
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        messages=[{"role": "user", "content": prompt}],
        output_format=FirmExtraction,
    )
    if response.stop_reason == "refusal":
        raise RuntimeError(f"refused: {getattr(response.stop_details, 'category', None)}")
    if response.stop_reason == "max_tokens":
        raise RuntimeError("output cut off at max_tokens")
    data = response.parsed_output
    # Drop any fund size whose supporting quote is not in the source text verbatim.
    flat = " ".join(prompt.split()).lower()
    for fund in data.funds:
        date_ok = lambda v: v if re.fullmatch(r"\d{4}-\d{2}-\d{2}", v or "") else None
        fund.first_close = date_ok(fund.first_close)
        fund.final_close = date_ok(fund.final_close)
        quote = " ".join((fund.size_quote or "").split()).lower()
        has_size = fund.target_size_low_usd_m is not None or fund.target_size_high_usd_m is not None
        if has_size and (not quote or quote not in flat):
            fund.target_size_low_usd_m = fund.target_size_high_usd_m = None
            fund.size_quote = None
        elif has_size:
            fund.target_size_low_usd_m = fund.target_size_low_usd_m or fund.target_size_high_usd_m
            fund.target_size_high_usd_m = fund.target_size_high_usd_m or fund.target_size_low_usd_m
    return data, response.usage, len(prompt)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("db")
    ap.add_argument("--limit", type=int, help="extract a random sample of this many firms")
    ap.add_argument("--firm", help="re-extract one firm by name")
    ap.add_argument("--workers", type=int, default=6)
    args = ap.parse_args()

    db = sqlite3.connect(args.db, check_same_thread=False)
    db.row_factory = sqlite3.Row
    db.execute("""create table if not exists extractions (
        firm_id integer primary key, data text, input_tokens integer, output_tokens integer,
        input_chars integer, large_input integer, error text)""")
    lock = threading.Lock()

    if args.firm:
        firms = db.execute("select * from firms where name = ?", (args.firm,)).fetchall()
        db.execute("delete from extractions where firm_id in (select id from firms where name = ?)", (args.firm,))
    else:
        firms = db.execute("""select * from firms where id not in
                              (select firm_id from extractions where error is null)""").fetchall()
        if args.limit:
            random.seed(42)
            firms = random.sample(firms, min(args.limit, len(firms)))
    # Firms with no note or email text have nothing to extract from yet.
    todo = []
    for f in firms:
        texts = db.execute("select path, kind, text from texts where firm_id = ? order by kind desc, path",
                           (f["id"],)).fetchall()
        if texts:
            files = [r[0] for r in db.execute(
                "select file_name from documents where firm_id = ? and ext not in ('docx','eml') order by path",
                (f["id"],))]
            todo.append((f, [tuple(t) for t in texts], files))
    print(f"{len(todo)} firms to extract ({len(firms) - len(todo)} skipped: no notes or emails)")

    client = anthropic.Anthropic(api_key=os.environ.get("GP_ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_API_KEY"))
    tot_in = tot_out = done = failed = 0
    with ThreadPoolExecutor(args.workers) as pool:
        futures = {pool.submit(extract_one, client, f, t, fl): f for f, t, fl in todo}
        for fut in as_completed(futures):
            firm = futures[fut]
            try:
                data, usage, chars = fut.result()
                row = (firm["id"], data.model_dump_json(), usage.input_tokens, usage.output_tokens,
                       chars, int(chars > LARGE_INPUT_CHARS), None)
                tot_in += usage.input_tokens
                tot_out += usage.output_tokens
                done += 1
            except (anthropic.APIError, RuntimeError, ValueError) as e:
                row = (firm["id"], None, 0, 0, 0, 0, f"{type(e).__name__}: {e}")
                failed += 1
                print(f"  failed: {firm['name']}: {e}", file=sys.stderr)
            with lock:
                db.execute("insert or replace into extractions values (?,?,?,?,?,?,?)", row)
                db.commit()
            if (done + failed) % 25 == 0:
                print(f"  {done + failed}/{len(todo)}")

    cost = tot_in / 1e6 * PRICE_IN + tot_out / 1e6 * PRICE_OUT
    print(f"done: {done} extracted, {failed} failed")
    print(f"tokens: {tot_in:,} in, {tot_out:,} out, about ${cost:,.2f}")
    if done:
        remaining = db.execute("""select count(distinct firm_id) from texts where firm_id not in
                                  (select firm_id from extractions where error is null)""").fetchone()[0]
        print(f"estimated cost for the remaining {remaining} firms: about ${cost / done * remaining:,.2f}")


if __name__ == "__main__":
    main()
