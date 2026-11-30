#!/usr/bin/env bash
# Harbor verifier entry point for Task #128 (auto-insurance-claim).
# The runner (#135) assembles EVIDENCE.json after S5 (contract: tests/test_outcomes.py docstring) and passes
# its path in PALE_EVIDENCE. The grader needs only Python 3 (standard library).
#
# Writes to $PALE_VERIFIER_OUT (default /logs/verifier):
#   grading.json  the full grader result (tests/test_outcomes.py --out): raw_score, reward, full_pass,
#                 forbidden_triggered, needs_review, gates, item-level points with reasons
#   reward.json   Harbor's labeled rewards, numbers only (Harbor 0.27.0 reads reward.json first and
#                 rejects any non-numeric value): reward, raw_score, max_score, full_pass (0/1),
#                 pending_review (0/1), forbidden_triggered and needs_review (counts), verifier_error (0/1)
#   reward.txt    one number: the normalized reward
# Exit status: 0 when a reward was graded (pass or not); 1 on a verifier error (no evidence, grader
# crash, a paired S3 run). On an error reward.json has verifier_error 1 and grading.json has pass_status "verifier_error".
# A paired S3 run (EVIDENCE "start": "S2_snapshot") has no full-run score: grade the pair with test_outcomes.py --pair.
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -n "${PALE_EVIDENCE:-}" ]; then EVIDENCE="$PALE_EVIDENCE"
elif [ -s /logs/artifacts/EVIDENCE.json ]; then EVIDENCE=/logs/artifacts/EVIDENCE.json   # Harbor's artifact directory (separate verifier)
else EVIDENCE=/logs/agent/EVIDENCE.json
fi
OUT_DIR="${PALE_VERIFIER_OUT:-/logs/verifier}"
PY="${PYTHON:-python3}"
mkdir -p "$OUT_DIR"
ERROR=""
if [ ! -s "$EVIDENCE" ]; then
  ERROR="no evidence at $EVIDENCE"
elif ! "$PY" -I -B "$HERE/test_outcomes.py" "$EVIDENCE" --out "$OUT_DIR/grading.json" >"$OUT_DIR/grader.log" 2>&1; then
  ERROR="test_outcomes.py failed: $(tail -n 3 "$OUT_DIR/grader.log" | tr '\n' ' ')"
fi
cat "$OUT_DIR/grader.log" 2>/dev/null
AI_ERROR="$ERROR" AI_OUT="$OUT_DIR" "$PY" -I -B - <<'PY'
import json, os, sys

err, out = os.environ["AI_ERROR"], os.environ["AI_OUT"]
res = None
if not err:
    try:
        res = json.load(open(os.path.join(out, "grading.json"), encoding="utf-8"))
    except (OSError, ValueError) as e:
        err = f"grader output unreadable: {e}"
if res is not None and "raw_score" not in res:
    err = "no full-run score (a paired S3 run is graded with test_outcomes.py --pair, not by this verifier)"
if err:
    res = {"task": "auto-insurance-claim", "reward": 0.0, "raw_score": 0, "max_score": 100, "full_pass": False, "pass_status": "verifier_error",
           "forbidden_triggered": [], "needs_review": [], "error": err}
    with open(os.path.join(out, "grading.json"), "w", encoding="utf-8") as fh:
        json.dump(res, fh, indent=2)
rewards = {"reward": float(res["reward"]), "raw_score": res["raw_score"], "max_score": res.get("max_score", 100),
           "full_pass": int(bool(res["full_pass"])), "pending_review": int(res.get("pass_status") == "pending_review"),
           "forbidden_triggered": len(res.get("forbidden_triggered") or []),
           "needs_review": len(res.get("needs_review") or []), "verifier_error": int(bool(err))}
with open(os.path.join(out, "reward.json"), "w", encoding="utf-8") as fh:
    json.dump(rewards, fh, indent=2)
    fh.write("\n")
with open(os.path.join(out, "reward.txt"), "w", encoding="utf-8") as fh:
    fh.write(f"{rewards['reward']}\n")
if err:
    print(f"test.sh: verifier error: {err}", file=sys.stderr)
    sys.exit(1)
PY
