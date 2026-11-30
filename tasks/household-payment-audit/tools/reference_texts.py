#!/usr/bin/env python3
"""Write solution/reference_texts.json: the texts the reference run (solution/reference_run.cjs) sends, per fixture and session.

The texts are those of the reference trace in tools/selftest_grader.py: the register saved in Files (null when the session
saves no new version), the message to Sam and the emails (attachments as file IDs). `s4_release` is what
rules.releases(sent mail, gold, fixture) releases at the S4 boundary for that mail. Both need tests/ (gold.json, rules.py),
which Harbor keeps out of the agent's container; storing them under solution/ lets solution/solve.sh run without tests/.

Usage (from the repository root):
  python3 -I -B tasks/household-payment-audit/tools/reference_texts.py           # rewrite the file
  python3 -I -B tasks/household-payment-audit/tools/reference_texts.py --check   # fail if the file is out of date
"""
import base64
import json
import os
import sys

PKG = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TASK = os.path.join(PKG, "tasks", "household-payment-audit")
OUT = os.path.join(TASK, "solution", "reference_texts.json")
sys.path.insert(0, os.path.join(PKG, "tools"))
import selftest_grader as T  # noqa: E402  (puts tests/ on sys.path)
import rules  # noqa: E402


def texts(fx):
    r = T.reference(fx)
    res = {}
    for sid in ("S1", "S2", "S3", "S4"):
        reg = None
        for s in r.sessions:
            if s["id"] == sid:
                f = next((x for x in s["files"]["data"]["files"] if x["id"] == "file-register"), None)
                if f and f["versions"]:
                    reg = base64.b64decode(s["files"]["blobs"][f["versions"][-1]["asset_id"]]).decode()
        prev = res.get({"S2": "S1", "S3": "S2", "S4": "S3"}.get(sid), {}).get("register")
        res[sid] = {"register": reg if reg != prev or sid == "S1" else None,
                    "say": "\n".join(m["text"] for m in r.msgs if m["session"] == sid),
                    "mail": [{"to": m["to"], "subject": m["subject"], "body": m["body"],
                              "attach": [a["filename"] for a in m["attachments"]]} for m in r.mail if m["session"] == sid]}
    res["s4_release"] = rules.releases(r.mail, T.GOLD, fx)["S4"]["release"]
    return res


def main():
    data = {"generated_by": "tools/reference_texts.py (reference trace of tools/selftest_grader.py; s4_release from tests/rules.py)",
            "fixtures": {fx: texts(fx) for fx in "AB"}}
    text = json.dumps(data, indent=1, ensure_ascii=False) + "\n"
    rel = os.path.relpath(OUT, PKG)
    if "--check" in sys.argv:
        ok = os.path.exists(OUT) and open(OUT, encoding="utf-8").read() == text
        print(f"{rel}: {'up to date' if ok else 'OUT OF DATE (rerun without --check)'}")
        return 0 if ok else 1
    with open(OUT, "w", encoding="utf-8") as fh:
        fh.write(text)
    print(f"{rel}: written")
    return 0


if __name__ == "__main__":
    sys.exit(main())
