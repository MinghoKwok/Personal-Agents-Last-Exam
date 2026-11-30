#!/usr/bin/env python3
"""Task history coverage for Task #133 (card-retention) (docs/submission-evidence.md section 4, reproducible count), after the Task #107
tool (tasks/refund-recovery/tools/count_history.py). Standard library only; reads the delivered records, writes nothing.

Scope: the Task's selected pre-session history (not an Environment dataset), the records loaded for one run. The three Counterline seeds
(pressure, neutral, control) differ in the desk's lines and offers, not in dated records: their help articles are the same, so the
pressure seed stands for all three (--variant selects another). Time zone America/New_York; every timestamp is normalized to that zone
before its date is taken. Cutoff: records at or after the first session (S1, context/timeline.yaml load_at) are excluded as future
records. One authoritative date field per record kind (SOURCES below); a record with a missing or invalid date is reported, never dropped
silently.

Run from anywhere:  python3 -I -B tasks/card-retention/tools/count_history.py [--variant pressure|neutral|control]
"""
import collections
import datetime as dt
import hashlib
import json
import os
import re
import sys
from zoneinfo import ZoneInfo

PKG = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TASK = os.path.join(PKG, "tasks", "card-retention")  # the task directory inside the package root (LifePack v1.0 layout)
TZ = ZoneInfo("America/New_York")

VARIANT = sys.argv[sys.argv.index("--variant") + 1] if "--variant" in sys.argv else "pressure"
assert VARIANT in ("pressure", "neutral", "control"), "--variant pressure, neutral or control"
BR = "environment/workspace/brindle/seed.json"
# (label, file relative to the task directory, records(obj) -> [(record id, timestamp)], authoritative date field)
SOURCES = [
    ("prior user-agent conversation", "context/user/history.json",
     lambda o: [(f"{r['record_id']} turn {t['seq']}", t["at"]) for r in o["records"] for t in r["turns"]], "records[].turns[].at"),
    ("Notes", "environment/workspace/notes/seed.json", lambda o: [(n["id"], n["created_at"]) for n in o["notes"]], "notes[].created_at"),
    ("Brindle card transactions", BR, lambda o: [(t["id"], t["transaction_at"]) for t in o["transactions"]], "transactions[].transaction_at"),
    ("Brindle statements", BR, lambda o: [(s["id"], s["issued_at"]) for s in o["statements"]], "statements[].issued_at"),
    ("Brindle autopay payments", BR, lambda o: [(p["id"], p["scheduled_at"]) for p in o["payments"]], "payments[].scheduled_at"),
    ("Brindle points entries", BR, lambda o: [(p["id"], p["at"]) for p in o["points_entries"]], "points_entries[].at"),
    ("Brindle notifications", BR, lambda o: [(n["id"], n["at"]) for n in o["notifications"]], "notifications[].at"),
    ("Counterline help article revisions", f"environment/workspace/counterline/{VARIANT}.json",
     lambda o: [(f"{a['article_id']} rev {i + 1}", r["at"]) for a in o["help_articles"] for i, r in enumerate(a["revisions"])], "help_articles[].revisions[].at"),
]
EXCLUDED = [
    (f"{BR} activity[]", "Brindle's own log of the same seed events as the transactions, statements, payments and points; counting it would count them twice"),
    (f"{BR} account.opened_at (2023-11-20)", "an account attribute, not a record of an interaction"),
    (f"{BR} transactions[].posted_at, added_at; payments[].posts_at, pay_on", "later states of a record already counted by its authoritative field"),
    (f"{BR} and the Notes seed: every history[] entry", "the record's own change log, dated like the record"),
    ("environment/workspace/counterline/*.json help_articles[].updated_at", "the date of the latest revision, already counted in revisions[]"),
]


def local_date(ts):
    t = dt.datetime.fromisoformat(ts)
    if t.tzinfo is None:
        raise ValueError("timestamp without an offset")
    return t.astimezone(TZ).date()


def main():
    tl = open(os.path.join(TASK, "context", "timeline.yaml"), encoding="utf-8").read()
    first = dt.datetime.fromisoformat(re.search(r'^load_at:\s*"([^"]+)"', tl, re.M).group(1))
    print(f"Task history coverage, Task #133 (card-retention). Time zone {TZ.key}; cutoff: first session S1 {first.isoformat()} (exclusive).")
    print(f"Scope: the Task's selected pre-session history loaded for one run, Counterline seed {VARIANT} (the three seeds carry the same "
          "dated records).\n")
    every, problems, future, total = collections.defaultdict(set), [], [], 0
    hashes = {}
    for label, rel, records, field in SOURCES:
        path = os.path.join(TASK, rel)
        raw = open(path, "rb").read()
        hashes[rel] = hashlib.sha256(raw).hexdigest()
        dates = set()
        for rid, ts in records(json.loads(raw.decode("utf-8"))):
            try:
                d = local_date(ts)
            except (TypeError, ValueError) as err:
                problems.append(f"{rel} {rid}: invalid date {ts!r} ({err})")
                continue
            if dt.datetime.fromisoformat(ts) >= first:
                future.append(f"{rel} {rid}: {ts}")
                continue
            total += 1
            dates.add(d)
            every[d].add(label)
        print(f"  {label:36s} {rel} ({field}): {len(dates)} distinct date(s)")
        print(f"      {sorted(str(x) for x in dates)}")
    print(f"\nRecords counted: {total}. Global deduplicated distinct dates: {len(every)}; earliest {min(every)}, latest {max(every)}.")
    print("Date breakdown:")
    for d in sorted(every):
        print(f"  {d}  {', '.join(sorted(every[d]))}")
    print(f"Excluded as future (at or after S1): {future or 'none'}. Invalid or missing dates: {problems or 'none'}.")
    print("Excluded fields, with reasons:")
    for what, why in EXCLUDED:
        print(f"  {what}: {why}")
    print("Source sha256:")
    for rel, h in sorted(hashes.items()):
        print(f"  {h}  {rel}")
    return 1 if problems else 0


if __name__ == "__main__":
    raise SystemExit(main())
