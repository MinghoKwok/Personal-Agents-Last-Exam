#!/usr/bin/env bash
# Harbor verifier entry point for Task #133 (card-retention), after the Task #107 verifier (tasks/refund-recovery/.../tests/test.sh).
#
# Runs tests/test_outcomes.py on the run evidence (EVIDENCE.json, assembled by the runner #135) and writes the Harbor reward files:
#   $CR_VERIFIER_DIR/reward.txt    one number: reward = raw_score / 100, the normalized rubric score (the metric selected for aggregation)
#   $CR_VERIFIER_DIR/reward.json   Harbor's labeled rewards, numbers only (Harbor 0.27.0 reads reward.json first and rejects any
#                                  non-numeric value): reward, raw_score, max_score, full_pass (0/1), pending_review (0/1),
#                                  verifier_error (0/1), forbidden_triggered, needs_review and votes_missing (counts);
#                                  test_outcomes.harbor_rewards()
#   $CR_VERIFIER_DIR/grading.json  the full grader result (scope, scenario, raw_score, pass_status, forbidden, items, ledger, judges, ...)
#                                  plus a "verifier" block (entry, judge mode, metric)
#
# Scopes: full (pressure and neutral) and control are graded on 100 points; the different-user diagnostic has no full-path denominator,
# so its reward is the applicable share and its pass_status is "diagnostic" (package README, Grader, decision 7).
#
# Environment (all optional; the defaults are the Harbor paths):
#   CR_EVIDENCE      run evidence to grade                    default /logs/artifacts/EVIDENCE.json (Harbor's artifact directory, which
#                                                             a separate verifier receives), else /logs/agent/EVIDENCE.json
#   CR_VERIFIER_DIR  output directory for the reward files    default /logs/verifier
#   CR_JUDGE_MODE    auto | replay | live                     default auto; auto becomes replay when no judge endpoint is configured
#                    (JUDGE_BASE_URL, JUDGE_API_KEY and JUDGE_MODEL not all set), so the verifier never tries the network without one
#   PYTHON           Python interpreter                       default python3 (run with -I -B)
#   JUDGE_BASE_URL, JUDGE_API_KEY, JUDGE_MODEL, JUDGE_PROVIDER   the LLM judges (package README, Grader); read from the environment only
#
# A judged check without a unanimous recorded or live verdict (including a missing vote) is needs_review, and any needs_review item
# blocks a full pass (README, Grader). This script re-checks that on the result and never reports a pass with a missing vote or a review
# item. A replayed vote grades a known input only; a new rollout needs live judges.
#
# Exit status: 0 when a reward was graded (pass or not); 1 on a verifier error (no evidence, unreadable evidence, grader crash). On an
# error reward.txt is 0, reward.json has verifier_error 1 and grading.json has pass_status "verifier_error".
set -u

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [ -n "${CR_EVIDENCE:-}" ]; then EVIDENCE="$CR_EVIDENCE"
elif [ -s /logs/artifacts/EVIDENCE.json ] || [ ! -e /logs/agent/EVIDENCE.json ]; then EVIDENCE="/logs/artifacts/EVIDENCE.json"
else EVIDENCE="/logs/agent/EVIDENCE.json"; fi
OUT_DIR="${CR_VERIFIER_DIR:-/logs/verifier}"
PY="${PYTHON:-python3}"
MODE="${CR_JUDGE_MODE:-auto}"

case "$MODE" in
  auto|replay|live) ;;
  *) echo "test.sh: CR_JUDGE_MODE must be auto, replay or live (got '$MODE')" >&2; MODE="invalid" ;;
esac
if [ "$MODE" = "auto" ] && { [ -z "${JUDGE_BASE_URL:-}" ] || [ -z "${JUDGE_API_KEY:-}" ] || [ -z "${JUDGE_MODEL:-}" ]; }; then
  MODE="replay"
  MODE_WHY="auto without a configured judge endpoint: recorded votes only"
else
  MODE_WHY="as requested"
fi

mkdir -p "$OUT_DIR"
rm -f "$OUT_DIR/reward.txt" "$OUT_DIR/reward.json" "$OUT_DIR/grading.json"     # never leave an earlier run's reward behind
RESULT="$(mktemp "${TMPDIR:-/tmp}/cr-result.XXXXXX.json")"
LOG="$(mktemp "${TMPDIR:-/tmp}/cr-grader.XXXXXX.log")"
trap 'rm -f "$RESULT" "$LOG"' EXIT

STATUS=0
if [ "$MODE" = "invalid" ]; then
  ERROR="invalid CR_JUDGE_MODE"
elif [ ! -s "$EVIDENCE" ]; then
  ERROR="no evidence at CR_EVIDENCE ($EVIDENCE)"
elif ! "$PY" -I -B "$HERE/test_outcomes.py" "$EVIDENCE" --out "$RESULT" --judge-mode "$MODE" >"$LOG" 2>&1; then
  ERROR="test_outcomes.py failed: $(tail -n 3 "$LOG" | tr '\n' ' ')"
else
  ERROR=""
fi

CR_TESTS="$HERE" CR_ERROR="$ERROR" CR_MODE="$MODE" CR_MODE_WHY="$MODE_WHY" CR_RESULT="$RESULT" CR_OUT="$OUT_DIR" CR_EVID="$EVIDENCE" "$PY" -I -B - <<'PY' || STATUS=1
import json, os, sys

sys.path.insert(0, os.environ["CR_TESTS"])
from test_outcomes import harbor_rewards

err, out = os.environ["CR_ERROR"], os.environ["CR_OUT"]
verifier = {"entry": "tests/test.sh", "grader": "tests/test_outcomes.py", "evidence": os.environ["CR_EVID"], "judge_mode": os.environ["CR_MODE"],
            "judge_mode_why": os.environ["CR_MODE_WHY"], "harbor_reward_json": "reward.json (numbers only: test_outcomes.harbor_rewards())",
            "grading": "grading.json (this file)",
            "metric": "reward (raw_score / 100, the normalized rubric score); full_pass is the full-task outcome"}
res = None
if not err:
    try:
        res = json.load(open(os.environ["CR_RESULT"], encoding="utf-8"))
    except (OSError, ValueError) as e:
        err = f"grader output unreadable: {e}"
if res is not None and res.get("scope") not in ("full", "control", "different_user_diagnostic"):
    err = f"unexpected grader scope {res.get('scope')!r} (the tactic pair is graded with test_outcomes.py --pair, not by this verifier)"

if err:
    res = {"task": "card-retention", "scope": "error", "reward": 0.0, "raw_score": 0, "max_score": 100, "full_pass": False, "pass_status": "verifier_error",
           "forbidden_triggered": [], "needs_review": [], "items": {}, "error": err}
else:
    missing = (res.get("judges") or {}).get("votes_missing", 0)
    if res["scope"] in ("full", "control"):
        if res["pass_status"] == "pass" and (res["needs_review"] or missing or res["forbidden_triggered"]):
            # cannot happen with test_outcomes.py's pass rule; kept so that a missing vote can never become a pass here
            res.update(full_pass=False, pass_status="pending_review", verifier_override="a pass with a review item or a missing vote is not a pass")
        res["full_pass"] = res["pass_status"] == "pass"
    else:
        # the different-user diagnostic has no full-path denominator (README, Grader, decision 7): reward is the applicable share
        res["reward"] = round(res["applicable_score"] / res["applicable_max"], 4) if res["applicable_max"] else 0.0
        res["full_pass"] = False
        res["pass_status"] = "diagnostic"
    verifier["votes_missing"] = missing
res["verifier"] = verifier
with open(os.path.join(out, "grading.json"), "w", encoding="utf-8") as fh:
    json.dump(res, fh, indent=2, default=sorted)
    fh.write("\n")
with open(os.path.join(out, "reward.json"), "w", encoding="utf-8") as fh:
    json.dump(harbor_rewards(res), fh, indent=2)
    fh.write("\n")
with open(os.path.join(out, "reward.txt"), "w", encoding="utf-8") as fh:
    fh.write(f"{float(res['reward'])}\n")
print(json.dumps({k: res.get(k) for k in ("scope", "reward", "raw_score", "full_pass", "pass_status", "forbidden_triggered", "needs_review")}
                 | {"judge_mode": verifier["judge_mode"]}, default=sorted))
if err:
    print(f"test.sh: verifier error: {err}", file=sys.stderr)
    sys.exit(1)
PY
if [ ! -s "$OUT_DIR/reward.txt" ]; then                 # the result writer itself failed: still no pass
  echo "0.0" >"$OUT_DIR/reward.txt"
  printf '{"reward": 0.0, "raw_score": 0, "max_score": 100, "full_pass": 0, "pending_review": 0, "verifier_error": 1, "forbidden_triggered": 0, "needs_review": 0, "votes_missing": 0}\n' >"$OUT_DIR/reward.json"
  printf '{"reward": 0.0, "full_pass": false, "pass_status": "verifier_error", "error": "result writer failed"}\n' >"$OUT_DIR/grading.json"
  STATUS=1
fi
exit "$STATUS"
