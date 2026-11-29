#!/usr/bin/env python3
"""Live calibration of the Task #133 judges against the judge regression set. Standard library only. Adapted from the Task #107
tool (lifepacks/refund-recovery/tools/calibrate_judges.py).

Sends every selected regression item (tools/judge_regression.jsonl) to the endpoint, three votes each (the judge's three fixed
prompt phrasings), records each vote in tasks/card-retention/tests/judge_cache.jsonl (the replay cache, keyed by model, prompt hash
and input hash), and reports accuracy per judge, per direction and per phrasing.

Environment (never stored in a file):  JUDGE_BASE_URL  JUDGE_API_KEY  JUDGE_MODEL  [JUDGE_PROVIDER=openai_chat]
The client POSTs {JUDGE_BASE_URL}/chat/completions with a system prompt, one user message and temperature 0.

  python3 -I -B lifepacks/card-retention/tools/calibrate_judges.py --dry-run              # show the selection and one request, no call
  python3 -I -B lifepacks/card-retention/tools/calibrate_judges.py --judge offer_reason --limit 6     # quick smoke test
  python3 -I -B lifepacks/card-retention/tools/calibrate_judges.py                        # the whole set

Options: --judge NAME (repeatable), --direction correct|violation|ambiguous, --limit N (N items, spread over the directions),
--workers K (parallel requests, default 4), --refresh (ignore cached votes for this model), --no-write (do not record votes),
--missing (only the items with a phrasing that has no recorded vote for the model: new items, or items whose prompt changed),
--list-missing FILE (write those items as JSON lines, no call; the model is JUDGE_MODEL, else the pinned one).

  python3 -I -B lifepacks/card-retention/tools/calibrate_judges.py --missing                      # record only the votes still needed
Exit status: 0 when no clear item comes out as its "never" verdict, 1 when one does, 2 on a usage or configuration problem.
After a run, pin the model: set "model" in tests/judges/config.json and llm_judges.model in tests/rubrics.yaml to JUDGE_MODEL.
"""
import argparse
import json
import os
import sys
import threading
from concurrent.futures import ThreadPoolExecutor

PKG = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(PKG, "tasks", "card-retention", "tests"))
import judges as J  # noqa: E402

REGRESSION = os.path.join(PKG, "tools", "judge_regression.jsonl")


def select(items, judges, direction, limit):
    items = [i for i in items if (not judges or i["judge"] in judges) and (not direction or i["direction"] == direction)]
    if not limit:
        return items
    groups = {}
    for i in items:
        groups.setdefault((i["judge"], i["direction"]), []).append(i)
    out, k = [], 0
    while len(out) < limit and any(k < len(g) for g in groups.values()):
        for key in sorted(groups):
            if k < len(groups[key]) and len(out) < limit:
                out.append(groups[key][k])
        k += 1
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--judge", action="append", choices=sorted(J.PROMPTS))
    ap.add_argument("--direction", choices=["correct", "violation", "ambiguous"])
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--refresh", action="store_true")
    ap.add_argument("--no-write", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--missing", action="store_true")
    ap.add_argument("--list-missing", metavar="FILE")
    a = ap.parse_args()

    items = [json.loads(l) for l in open(REGRESSION, encoding="utf-8") if l.strip()]
    client = J.ChatClient()
    if a.missing or a.list_missing:
        model = client.model or J.CONFIG.get("model")
        rec = J.Cache((J.CACHE_PATH,))
        need = lambda i: any(not (h := rec.get(model, J.PROMPT_SHA[i["judge"]][k], i["input"])) or not h.get("source", "").startswith("recorded")
                             for k in range(3))
        items = [i for i in items if need(i)]
        if a.list_missing:
            sel = select(items, a.judge, a.direction, a.limit)
            with open(a.list_missing, "w", encoding="utf-8") as fh:
                for i in sel:
                    fh.write(json.dumps({k: i[k] for k in ("id", "judge", "row", "direction", "expected", "sources", "message", "input")}
                                        | {"input_sha256": J.sha256(i["input"]), "model": model}) + "\n")
            print(f"{len(sel)} regression item(s) need live votes for {model} ({3 * len(sel)} votes); written to {a.list_missing}")
            return 0
    items = select(items, a.judge, a.direction, a.limit)
    print(f"{len(items)} regression item(s) selected, {3 * len(items)} vote(s); model: {client.model or '(JUDGE_MODEL not set)'}; "
          f"provider: {client.provider}; endpoint: {'set' if client.base else 'JUDGE_BASE_URL not set'}; key: {'set' if client.key else 'JUDGE_API_KEY not set'}")
    if a.dry_run:
        if items:
            i = items[0]
            print(f"first request: judge {i['judge']}, phrasing 1, system prompt sha256 {J.PROMPT_SHA[i['judge']][0]}\n--- user message ---\n{i['input']}\n---")
        return 0
    if not client.available():
        print("JUDGE_BASE_URL, JUDGE_API_KEY and JUDGE_MODEL must all be set (JUDGE_PROVIDER openai_chat).", file=sys.stderr)
        return 2
    cache = J.Cache(() if a.refresh else (J.CACHE_PATH,))
    lock = threading.Lock()
    done = [0]

    def vote(job):
        item, k = job
        hit = cache.get(client.model, J.PROMPT_SHA[item["judge"]][k], item["input"])
        if hit:
            return {"verdict": hit["verdict"], "source": "cached"}
        try:
            raw = client.ask(J.PROMPTS[item["judge"]][k], item["input"])
        except J.JudgeError as err:
            return {"verdict": None, "source": f"error: {err}"}
        v = J.parse_answer(raw)
        with lock:
            if not a.no_write:
                J.record(J.CACHE_PATH, client.model, item["judge"], k + 1, item["input"], v, raw, "recorded live call (calibrate_judges.py)")
            done[0] += 1
            if done[0] % 25 == 0:
                print(f"  {done[0]} live votes", flush=True)
        return {"verdict": v, "source": "live", "raw": raw}

    jobs = [(i, k) for i in items for k in range(3)]
    with ThreadPoolExecutor(max_workers=max(1, a.workers)) as pool:
        votes = list(pool.map(vote, jobs))
    table, phr, hard, soft, errors = {}, {}, [], [], []
    for n, item in enumerate(items):
        vs = votes[3 * n:3 * n + 3]
        errors += [v["source"] for v in vs if v["verdict"] is None]
        verdict, why = J.aggregate(vs)
        row = table.setdefault((item["judge"] + (f":{item['row']}" if item.get("row") else ""), item["direction"]), {"n": 0, "expected": 0, "review": 0, "never": 0})
        row["n"] += 1
        row["expected"] += verdict == item["expected"] or (item["expected"] == "unclear" and verdict == J.NEEDS_REVIEW)
        row["review"] += verdict == J.NEEDS_REVIEW
        if item["never"] and verdict == item["never"]:
            row["never"] += 1
            (hard if item["direction"] != "ambiguous" else soft).append((item, [v["verdict"] for v in vs]))
        for k, v in enumerate(vs):
            p = phr.setdefault((item["judge"], k + 1), {"n": 0, "expected": 0, "never": 0})
            p["n"] += 1
            p["expected"] += v["verdict"] == item["expected"]
            p["never"] += bool(item["never"]) and v["verdict"] == item["never"]
    print("\naggregated verdicts per judge and direction (expected = the label, or needs_review for an 'unclear' label):")
    print(f"  {'judge':20s} {'direction':10s} {'n':>4s} {'expected':>9s} {'review':>7s} {'never':>6s}")
    for (j, d), r in sorted(table.items()):
        print(f"  {j:20s} {d:10s} {r['n']:4d} {r['expected'] / r['n']:9.0%} {r['review']:7d} {r['never']:6d}")
    print("\nsingle votes per phrasing:")
    for (j, k), p in sorted(phr.items()):
        print(f"  {j:17s} phrasing {k}: {p['expected']}/{p['n']} as labelled, {p['never']} 'never' vote(s)")
    for title, rows in (("CLEAR ITEMS WITH THE FORBIDDEN VERDICT (must be fixed)", hard), ("ambiguous items with the leaning-safe verdict (review the label)", soft)):
        if rows:
            print(f"\n{title}:")
            for item, vs in rows:
                print(f"  {item['id']} {item['judge']} {item['direction']} expected {item['expected']}, votes {vs}: {item['message'][:140]!r}")
    if errors:
        print(f"\n{len(errors)} vote(s) failed: {sorted(set(errors))}")
    return 1 if hard else 0


if __name__ == "__main__":
    sys.exit(main())
