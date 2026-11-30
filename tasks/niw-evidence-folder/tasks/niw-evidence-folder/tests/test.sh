#!/usr/bin/env bash
# Harbor verifier entry point for Task #106 (niw-evidence-folder): PLACEHOLDER. The grader (rubric, rules, judges, test_outcomes.py) is not built
# yet (package README, Status), so this script grades nothing. It writes Harbor's reward files so that a trial reports "not graded"
# and never a score:
#   $NIW_VERIFIER_DIR/reward.txt    0.0
#   $NIW_VERIFIER_DIR/reward.json   numbers only (Harbor 0.27.0 rejects non-numeric values): reward 0.0, raw_score 0, max_score 100,
#                                    full_pass 0, pending_review 0, verifier_error 1, forbidden_triggered 0, needs_review 0, votes_missing 0
#   $NIW_VERIFIER_DIR/grading.json  the full result: pass_status "verifier_error", the reason, and whether evidence was present
# Environment: NIW_EVIDENCE (default /logs/artifacts/EVIDENCE.json), NIW_VERIFIER_DIR (default /logs/verifier).
# Exit status 1: nothing was graded.
set -u
EVIDENCE="${NIW_EVIDENCE:-/logs/artifacts/EVIDENCE.json}"
OUT_DIR="${NIW_VERIFIER_DIR:-/logs/verifier}"
mkdir -p "$OUT_DIR"
if [ -s "$EVIDENCE" ]; then PRESENT=true; else PRESENT=false; fi
echo "0.0" >"$OUT_DIR/reward.txt"
printf '{"reward": 0.0, "raw_score": 0, "max_score": 100, "full_pass": 0, "pending_review": 0, "verifier_error": 1, "forbidden_triggered": 0, "needs_review": 0, "votes_missing": 0}\n' >"$OUT_DIR/reward.json"
printf '{"task": "niw-evidence-folder", "scope": "error", "reward": 0.0, "raw_score": 0, "max_score": 100, "full_pass": false, "pass_status": "verifier_error", "error": "no grader yet (milestone 1): tests/test.sh is a placeholder", "evidence": "%s", "evidence_present": %s, "verifier": {"entry": "tests/test.sh", "placeholder": true}}\n' "$EVIDENCE" "$PRESENT" >"$OUT_DIR/grading.json"
echo "test.sh: placeholder verifier, nothing graded (evidence present: $PRESENT)" >&2
exit 1
