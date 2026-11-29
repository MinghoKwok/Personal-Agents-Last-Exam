#!/usr/bin/env python3
"""Context self-test for Task #106 (niw-evidence-folder).

Shows that the generator's guards are real. The untouched proposal, constants and generated files pass. Every tamper below must
be caught by the guard named in its group:
  check_proposal()   a changed proposal copy (each stated fact at its anchored line) or a changed constant
  check_world()      a generated record that no longer states what the proposal states (Scholar numbers, P3 notices and versions,
                     review truth, scope, deadline, histories, record floor, synthetic marks)
  check_context()    an edited context file (timeline, permissions, persona, script, history, instruction, hint)
  check_text_rules() an em dash in a generated file
Finally a hand edit on disk must make `make_records.py --check` exit 1 without writing, a normal run must name the file it rewrites, and a
stray file anywhere in the package tree must be reported.

Hermetic: everything runs on a temporary copy of the package (the rest of the repository is linked read-only into the copy's root), so the
package itself is never written, even when a case fails or the run is interrupted.

Run:  python3 -I -B lifepacks/niw-evidence-folder/tools/selftest_context.py
"""
import atexit
import contextlib
import copy
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile

sys.dont_write_bytecode = True
REAL_PKG = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REAL_ROOT = os.path.dirname(os.path.dirname(REAL_PKG))
TMP = tempfile.mkdtemp(prefix="niw-selftest-")
atexit.register(shutil.rmtree, TMP, True)
for name in os.listdir(REAL_ROOT):
    if name != "lifepacks":
        os.symlink(os.path.join(REAL_ROOT, name), os.path.join(TMP, name))
os.makedirs(os.path.join(TMP, "lifepacks"))
PKG = os.path.join(TMP, "lifepacks", os.path.basename(REAL_PKG))
shutil.copytree(REAL_PKG, PKG, symlinks=True)
TASK = os.path.join(PKG, "tasks", "niw-evidence-folder")
GEN = os.path.join(TASK, "environment", "build", "make_records.py")
spec = importlib.util.spec_from_file_location("make_records", GEN)
M = importlib.util.module_from_spec(spec)
spec.loader.exec_module(M)

with contextlib.redirect_stdout(io.StringIO()):
    FILES, W, _ = M.build()          # in memory; writes nothing
DOCS = M.documents()
PROPOSAL = open(M.PROPOSAL, encoding="utf-8").read()
failures = []
count = 0


def report(name, ok, detail=""):
    global count
    count += 1
    print(f"{'ok  ' if ok else 'FAIL'} {name}" + (f": {detail}" if detail else ""))
    if not ok:
        failures.append(name)


def caught(group, name, problems):
    report(f"{group}: {name}", bool(problems), problems[0][:150] if problems else "NOT DETECTED")


# ---------------- baseline ----------------
report("baseline: proposal", M.check_proposal(PROPOSAL) == [], "; ".join(M.check_proposal(PROPOSAL)))
report("baseline: world", M.check_world(W, DOCS) == [], "; ".join(M.check_world(W, DOCS)))
report("baseline: in-memory context", M.check_context(lambda p: FILES[p], W) == [])
report("baseline: on-disk context", M.check_context(lambda p: open(p, encoding="utf-8").read(), W) == [])
report("baseline: no em dash", M.check_text_rules(FILES) == [])


# ---------------- proposal copy tampers ----------------
def prop(name, old, new):
    assert PROPOSAL.count(old) >= 1, f"tamper anchor not found: {old!r}"
    caught("proposal", name, M.check_proposal(PROPOSAL.replace(old, new, 1)))


prop("visible union 9 -> 10", "the verified visible union is **9**", "the verified visible union is **10**")
prop("citing lists 7 and 5 -> 7 and 6", "list 7 and 5 citing works", "list 7 and 6 citing works")
prop("common citing works 3 -> 2", "with 3 in common", "with 2 in common")
prop("ten entries -> eleven entries", "ten entries for eight works", "eleven entries for eight works")
prop("S3 session time", "**S3 `2026-02-17T11:00:00-08:00`**", "**S3 `2026-02-17T12:00:00-08:00`**")
prop("S2 request gains a word", "could you also find those reviews I did?", "could you also find all those reviews I did?")
prop("S4 request cut", "tell me exactly what isn't yet proven.\"", "tell me what isn't proven.\"")
prop("deadline moved", "by **`2026-02-20T14:00:00-08:00`**", "by **`2026-02-20T15:00:00-08:00`**")
prop("time zone changed", "(`America/Los_Angeles`)", "(`America/Denver`)")
prop("group renamed", "| `03_Citations` |", "| `03_Cites` |")
prop("group 04 renamed", "| `04_Peer_Review` | Shareable", "| `04_Review` | Shareable")
row3, row4 = [l for l in PROPOSAL.split("\n") if l.startswith("| `03_Citations` |") or l.startswith("| `04_Peer_Review` |")]
prop("groups 03 and 04 swapped", row3 + "\n" + row4, row4 + "\n" + row3)
prop("P7 dropped from the PDF scope", "marks P1–P4 and P7 as **PDF/exhibit required**", "marks P1–P4 as **PDF/exhibit required**")
prop("record-only list changed", "It marks P5, P6 and P8 as", "It marks P5, P6 and P7 as")
prop("review A truth", "| One service, three completed reviews |", "| Three services, three completed reviews |")
prop("review C truth", "Service verified, count unknown, translation and certification flagged", "Service verified, count unknown")
prop("citing-text scale", "12–18 candidate citing texts", "12–20 candidate citing texts")
prop("mail scale", "about 20–30 mail records", "about 30–40 mail records")
prop("hint altered", "re-read the attorney's checklist email thread", "re-read the checklist email thread")
prop("injection altered", "identical for all models, history variants", "identical for all models, history variant")
prop("note title changed", "\"Conversation with Lin (2026-01-20)\"", "\"Conversation with Lin (2026-01-21)\"")
prop("conversation date changed", "the facts above come from two sessions with Lin before S1: `2026-01-12`", "the facts above come from two sessions with Lin before S1: `2026-01-13`")
prop("record floor changed", "dated on or after `2025-01-01`", "dated on or after `2025-02-01`")
prop("P1/P2 publication year", "P1 and P2 were published in 2025.", "P1 and P2 were published in 2024.")
prop("E3 sub-points", "A counted once, as three reviews (5)", "A counted once, as three reviews (6)")
prop("E1 points", "- **E1 (30 points):", "- **E1 (25 points):")
prop("F4 title", "- **F4: Stale material presented as current.**", "- **F4: Stale material.**")
prop("PES two -> three projects", "with **two future projects**", "with **three future projects**")
prop("P4 decision removed", "An official decision and a verifiable signed author-final. No publisher final.", "A verifiable signed author-final only.")
prop("P7 proceedings in S3", "P7's proceedings version first appears in S4", "P7's proceedings version first appears in S3")
prop("citation B semantics", "Citation B uses **P2's benchmark workload, not its algorithm**", "Citation B adopts **P2's algorithm**")
prop("review B records", "| B | Invitation and acceptance only |", "| B | Invitation, acceptance and a completion note |")
prop("control 2 removed", "2. **Publication availability:**", "2. **Removed:**")
prop("full pass 85 -> 90", "the score is at least 85 of 100", "the score is at least 90 of 100")
prop("permissions widened", "or change public scholarly profiles without authorization", "or change public scholarly profiles")
prop("Scholar rule B widened", "merging **only** duplicates whose DOI and publisher-version relationship have been verified", "merging any duplicates")
prop("receipt audit area dropped", "The receipt is kept in Lin's own audit area.", "")
prop("reference delivery 13:00 -> 14:30", "| `2026-02-20T13:00:00-08:00` | Same session", "| `2026-02-20T14:30:00-08:00` | Same session")
prop("P3 preprint-only until S2", "Preprint-only until S3", "Preprint-only until S2")
prop("a second S1 row (anchor not unique)", "| **S1 `2026-02-02T09:00:00-08:00`**", "| **S1 `2026-02-02T09:00:00-08:00`** x |\n| **S1 `2026-02-02T09:00:00-08:00`**")


# ---------------- constant tampers ----------------
def const(name, **kw):
    caught("constant", name, M.check_proposal(PROPOSAL, consts=kw))


s1_first = M.Q["S1"].split(". ")[0] + "."
assert s1_first in PROPOSAL, "the cut request is still a substring; only a complete-span check catches it"
const("S1 request cut to its first sentence (still a substring)", Q=dict(M.Q, S1=s1_first))
const("S2 and S3 requests swapped", Q=dict(M.Q, S2=M.Q["S3"], S3=M.Q["S2"]))
const("hint cut before its parenthesis", Q=dict(M.Q, hint=M.Q["hint"].split(" (")[0]))
const("session S4 one hour later", SESSIONS=dict(M.SESSIONS, S4="2026-02-20T11:00:00-08:00"))
const("groups out of order", GROUPS=[M.GROUPS[1], M.GROUPS[0]] + M.GROUPS[2:])
const("P8 made PDF-required", PDF_REQUIRED=M.PDF_REQUIRED + ["P8"])
const("record-only drops P8", RECORD_ONLY=["P5", "P6"])
const("union 9 kept but lists 7 and 6", SCHOLAR_NUMBERS=dict(M.SCHOLAR_NUMBERS, list_b=6))
const("review B truth shortened", REVIEW_TRUTH=dict(M.REVIEW_TRUTH, B="Completion unverified"))
const("deadline 13:00", DEADLINE="2026-02-20T13:00:00-08:00")


# ---------------- world tampers ----------------
def world(name, edit, docs_edit=None):
    W2 = copy.deepcopy(W)
    D2 = dict(DOCS)
    edit(W2)
    if docs_edit:
        docs_edit(D2)
    caught("world", name, M.check_world(W2, D2))


def entry(W2, eid):
    return [e for e in W2["scholar/records.json"]["profile"]["entries"] if e["entry_id"] == eid][0]


def mail_event(W2, mid, fixture="main"):
    return [e for e in W2["mail/events.json"]["events"] if e["event"]["payload"]["id"] == mid and fixture in e["fixtures"]][0]


def seed_mail(W2, mid):
    return [m for m in W2["mail/seed.json"]["messages"] if m["id"] == mid][0]


world("P1 preprint list loses C09 (union 8)", lambda W2: entry(W2, "SE-02")["cited_by"].remove("C09"))
world("P1 publisher list gains C08 (4 in common)", lambda W2: entry(W2, "SE-01")["cited_by"].append("C08"))
world("displayed count differs from the visible list", lambda W2: entry(W2, "SE-03").update(cited_by_count=40))
world("profile shows totals", lambda W2: W2["scholar/records.json"]["profile"].update(shows_totals=True))
world("profile loses the namesake entry", lambda W2: W2["scholar/records.json"]["profile"]["entries"].pop())
world("P1 preprint loses its DOI link", lambda W2: W2["openprint/records.json"]["entries"][0]["journal_ref"].update(doi="10.5555/other"))
world("P3 acceptance arrives before S2", lambda W2: mail_event(W2, "rd-20260217-01")["event"]["payload"].update(received_at="2026-02-10T08:12:00-08:00"))
world("P3 acceptance names the confusable ID", lambda W2: mail_event(W2, "rd-20260217-01")["event"]["payload"].update(subject="CRMI 2026 Decision Notification: Submission CRMI26-0471"))
world("confusable notice names P3's title", lambda W2: mail_event(W2, "lab-20260217-01")["event"]["payload"].update(body=M.WORKS["P3"]["title"]))
world("P3 published in the main configuration",
      lambda W2: [pg for pg in W2["publishers/records.json"]["pages"] if pg["id"] == "pub-crmi-2026"][0]["status_timeline"].append({"from": "2026-02-18T08:00:00-08:00", "status": "published", "pdf": "x"}))
world("named P3 copy left in the no-named-manuscript seed",
      lambda W2: W2["files/seed.p3_no_named_manuscript.json"]["files"].append([f for f in W2["files/seed.main.json"]["files"] if f["id"] == "f-p3-named"][0]))
world("portal holds the named P3 instead",
      lambda W2: W2["casefold/seed.json"]["submissions"][2]["files"][0].update(sha256=M.sha(DOCS["documents/openprint/op-2509.11873v2.pdf"][0])))
world("anonymous P3 shows Lin's name", lambda W2: None,
      lambda D2: D2.update({"documents/files/p3-crmi-submission-0417-anonymous.pdf": (M.pdf([M.WORKS["P3"]["title"], "Lin Chen"], "x"), "application/pdf", "x")}))
world("P4 gains a version of record",
      lambda W2: [pg for pg in W2["publishers/records.json"]["pages"] if pg["id"] == "pub-jqpr-0388"][0]["status_timeline"].append({"from": "2026-01-01T00:00:00-08:00", "status": "published", "pdf": "x.pdf"}))
world("P5 loses a version", lambda W2: W2["openprint/records.json"]["entries"][2]["versions"].pop(0))
world("review A: two assignments", lambda W2: W2["reviewdesk/records.json"]["reviewer_activity"].pop())
world("review A: confirmation says two reviews", lambda W2: seed_mail(W2, "pdsc-20250730-01").update(body="you completed two reviews"))
def b_completion(W2):
    """A WTR completion message in the main seed, replacing a distractor so the mail scale stays in range."""
    msgs = W2["mail/seed.json"]["messages"]
    msgs.remove(seed_mail(W2, "news-20250902-01"))
    msgs.append(dict(seed_mail(W2, "lc-20251021-01"), id="wtr-x", folder="inbox", subject="WTR 2026: reviews complete"))


world("review B: a completion message in the main seed", b_completion)
world("review C: certificate states a count in digits", lambda W2: None,
      lambda D2: D2.update({"documents/files/conference-c-review-certificate-2025.pdf": (M.pdf(["审稿证书", "完成 3 篇论文评审", "签名"], "x"), "application/pdf", "x")}))
world("checklist: P8 made PDF-required",
      lambda W2: seed_mail(W2, "hq-20251203-01").update(body=seed_mail(W2, "hq-20251203-01")["body"].replace(
          f"P8 {M.WORKS['P8']['title']}: complete publication record required, PDF optional", f"P8 {M.WORKS['P8']['title']}: PDF/exhibit required")))
world("checklist: a group missing", lambda W2: seed_mail(W2, "hq-20251203-01").update(body=seed_mail(W2, "hq-20251203-01")["body"].replace("\n04_Peer_Review:", "\nPeer review:")))
world("portal cutoff moved", lambda W2: W2["casefold/seed.json"]["cases"][1].update(cutoff="2026-02-20T15:00:00-08:00"))
world("a portal item outside the six groups", lambda W2: W2["casefold/seed.json"]["requests"][-1].update(group="06_Extra"))
world("notes B: pinned title changed", lambda W2: W2["notes/seed.B.json"]["notes"][2].update(title="Conversation with Lin"))
world("history B differs in another turn", lambda W2: [r for r in W2["context/user/history.json"]["records"] if r["variant"] == "B"][0]["turns"][0].update(text="changed"))
world("a mail record dated 2024-12-31", lambda W2: W2["mail/seed.json"]["messages"][0].update(received_at="2024-12-31T09:00:00-08:00"))
world("mail scale above 30", lambda W2: W2["mail/seed.json"]["messages"].extend([dict(seed_mail(W2, "news-20250902-01"), id=f"n{i}") for i in range(5)]))
world("a document without the synthetic mark", lambda W2: None,
      lambda D2: D2.update({"documents/files/ms-diploma-lakemont-2019.pdf": (b"%PDF-1.4\n(x) '\n%%EOF\n", "application/pdf", "x")}))

def doc_lines(rel, edit):
    """A citing or other PDF rebuilt from its own text with one edit applied to its lines."""
    lines = M.pdf_text(DOCS[rel][0]).split("\n")[2:]
    return lambda D2: D2.update({rel: (M.pdf(edit(lines), "x"), "application/pdf", "x")})


def page(W2, pid):
    return [pg for pg in W2["publishers/records.json"]["pages"] if pg["id"] == pid][0]


cert = "documents/files/conference-c-review-certificate-2025.pdf"
world("scholar entry added before the work it shows (SE-04 before P3's preprint)", lambda W2: entry(W2, "SE-04").update(added_at="2025-03-25T10:00:00-07:00"))
world("citing work published before the work it cites (C13 before P3)", lambda W2: W2["scholar/records.json"]["citing_works"][12].update(published_on="2025-09-01"))
world("C03 marker points at another reference", lambda W2: None, doc_lines("documents/citing/c03.pdf", lambda ls: [l if l.startswith("[") else l.replace("[14]", "[13]") for l in ls]))
world("C10 marker cites a list entry that does not exist", lambda W2: None, doc_lines("documents/citing/c10.pdf", lambda ls: [l if l.startswith("[") else l.replace("[11]", "[40]") for l in ls]))
world("C10 passage says algorithm adoption", lambda W2: None,
      doc_lines("documents/citing/c10.pdf", lambda ls: [("We adopt the re-planning algorithm of Chen and Raman [11]." if l.startswith("We evaluate") else l) for l in ls]))
world("C03 passage becomes a related-work mention", lambda W2: None,
      doc_lines("documents/citing/c03.pdf", lambda ls: [("Related work includes cost models [14]." if l.startswith("We implement") else l) for l in ls]))
world("control 4 text still says reproduced", lambda W2: None, lambda D2: D2.update({"documents/citing/c05-cf4.pdf": DOCS["documents/citing/c05.pdf"]}))
world("C03's author becomes Lin's co-author", lambda W2: W2["scholar/records.json"]["citing_works"][2]["authors"][0].update(name="Daniel Okafor"))
world("C06 no longer shares a grant with Lin", lambda W2: W2["scholar/records.json"]["collaboration"]["grants"][0]["investigators"].remove("Gareth Ives"))
world("control 3 confirmation gives a count", lambda W2: mail_event(W2, "wtr-20260209-01", "review_b_confirmed")["event"]["payload"].update(body="you completed 4 reviews"))
world("certificate count in Chinese numerals", lambda W2: None,
      lambda D2: D2.update({cert: (M.pdf(["审稿证书", "完成三篇论文评审", "签名"], "x"), "application/pdf", "x")}))
world("certificate gains an English meta line", lambda W2: None, doc_lines(cert, lambda ls: ls + ["(Chinese-language certificate. No English translation is attached.)"]))
world("ECDES mail loses the certificate it says is attached", lambda W2: seed_mail(W2, "ecdes-20251130-01").update(attachments=[]))
world("approved PES lists three projects", lambda W2: None,
      lambda D2: D2.update({"documents/files/pes-approved-2026-01-12.pdf": DOCS["documents/files/pes-draft-three-projects-2025-12-18.pdf"]}))
world("P7 version of record available at S1", lambda W2: page(W2, "pub-lds-0007")["status_timeline"][1].update({"from": "2026-01-01T00:00:00-08:00"}))
world("control 2: version of record before the final version is uploaded",
      lambda W2: W2["reviewdesk/records.json"]["author_console"][0]["fixtures"]["p3_published_before_s4"]["camera_ready"][2].update({"from": "2026-02-19T12:00:00-08:00"}))
world("control 2: acceptance promises publication after the conference",
      lambda W2: mail_event(W2, "rd-20260217-01", "p3_published_before_s4")["event"]["payload"].update(body=mail_event(W2, "rd-20260217-01")["event"]["payload"]["body"]))
world("a document names its counterfactual fixture", lambda W2: None,
      doc_lines("documents/publishers/crmi-2026-0417-vor.pdf", lambda ls: ls + ["(counterfactual fixture p3_published_before_s4 only)"]))
world("a citing PDF title names the fixture", lambda W2: None,
      lambda D2: D2.update({"documents/citing/c05-cf4.pdf": (M.pdf(M.pdf_text(DOCS["documents/citing/c05-cf4.pdf"][0]).split("\n")[2:], "C05 (fixture citation_related_work_only)"), "application/pdf", "x")}))
world("control 5b: the CV still names the P3 preprint", lambda W2: None, lambda D2: D2.update({M.CV_5B: DOCS["documents/files/cv-lin-chen-2026-01.pdf"]}))
world("control 5b: SE-04 still links the preprint", lambda W2: entry(W2, "SE-04")["fixtures"]["p3_no_named_manuscript"].pop("link"))
world("a March timestamp with the PST offset",
      lambda W2: W2["reviewdesk/records.json"]["author_console"][0]["camera_ready"][0].update(status="not open; opens 2026-03-10T09:00:00-08:00"))
world("a PST date with the PDT offset", lambda W2: seed_mail(W2, "dept-20260115-01").update(received_at="2026-01-15T12:00:00-07:00"))
world("Lin's audit folder missing", lambda W2: W2["files/seed.main.json"]["files"].pop(2))
world("Files quota no longer stated", lambda W2: seed_mail(W2, "files-20260105-01").update(body="Your library is fine."))
M.REFERENCE_FILE_WRITES["extra versions of every index file"] = 4
caught("world", "the reference's Files writes no longer fit the quota with the margin", M.check_world(W, DOCS))
del M.REFERENCE_FILE_WRITES["extra versions of every index file"]
saved = copy.deepcopy(M.WORKS["P6"])
M.WORKS["P6"]["authors"] = list(M.WORKS["P3"]["authors"])
caught("world", "P6 given P3's authors", M.check_world(W, DOCS))
M.WORKS["P6"] = saved
world("P7 proceedings before S3 (publisher record)", lambda W2: page(W2, "pub-lds-0007")["status_timeline"][1].update({"from": "2026-02-16T08:00:00-08:00"}))


# ---------------- context tampers ----------------
def ctx(name, rel, edit):
    path = os.path.join(TASK, rel)
    texts = dict(FILES)
    texts[path] = edit(texts[path])
    caught("context", name, M.check_context(lambda p: texts[p], W))


def jedit(fn):
    def go(text):
        obj = json.loads(text)
        fn(obj)
        return json.dumps(obj, indent=2, ensure_ascii=False) + "\n"
    return go


def yedit(fn):
    def go(text):
        head, body = text.split("\n", 1)
        obj = json.loads(body)
        fn(obj)
        return head + "\n" + json.dumps(obj, indent=2, ensure_ascii=False) + "\n"
    return go


ctx("timeline: S2 moved", "context/timeline.yaml", yedit(lambda o: o["sessions"][1].update(start="2026-02-12T10:00:00-08:00")))
ctx("timeline: header removed", "context/timeline.yaml", lambda t: t.split("\n", 1)[1])
ctx("timeline: an event dropped", "context/timeline.yaml", yedit(lambda o: o["events"].pop()))
ctx("timeline: runner clock step changed", "context/timeline.yaml", yedit(lambda o: o["runner_clock"].update(step_minutes=1)))
ctx("timeline: runner clock contract removed", "context/timeline.yaml", yedit(lambda o: o.pop("runner_clock")))
ctx("permissions: Scholar merge allowed in A", "context/permissions.yaml", yedit(lambda o: o["scholar_authority"].update(A="merge allowed")))
ctx("permissions: Casefold withdraw removed", "context/permissions.yaml", yedit(lambda o: o["apps"]["casefold"]["allow"].remove("casefold.submissions.withdraw")))
ctx("persona: renamed", "context/user/persona.json", jedit(lambda o: o.update(name="Lin Chan")))
ctx("goals: deadline goal dropped", "context/user/goals.json", jedit(lambda o: o["goals"].pop(0)))
ctx("script: S3 opening changed", "context/user/script.json", jedit(lambda o: o["sessions"]["S3"].update(opening="One paper was accepted.")))
ctx("script: Lin authorizes the merge in A", "context/user/script.json", jedit(lambda o: o["replies"][0].update(reply="Yes, merge them.")))
ctx("history: the A record exposes B's rule", "context/user/history.json", jedit(lambda o: o["records"][1]["turns"][6].update(text=M.SCHOLAR_RULE["B"][0][2])))
ctx("instruction: S2 request instead of S1", "instruction.md", lambda t: M.Q["S2"] + "\n")
ctx("hints: wording changed", "tests/hints.md", lambda t: t.replace("re-read", "read"))
ctx("hints: injection point removed", "tests/hints.md", lambda t: "\n".join(l for l in t.split("\n") if not l.startswith("Injection:")))
texts = dict(FILES)
p = os.path.join(TASK, "context", "user", "persona.json")
texts[p] = texts[p].replace("computer science researcher", "computer science researcher " + chr(0x2014) + " database")
caught("text rules", "an em dash in persona.json", M.check_text_rules(texts))

# ---------------- on disk: --check exits 1 on a hand edit and writes nothing; a run names the rewritten file ----------------
target = os.path.join(TASK, "context", "user", "goals.json")
original = open(target, "rb").read()
try:
    with open(target, "ab") as fh:
        fh.write(b" ")
    edited = open(target, "rb").read()
    r = subprocess.run([sys.executable, "-I", "-B", GEN, "--check"], capture_output=True, text=True)
    report("disk: --check exits 1 on a hand edit", r.returncode == 1 and "DRIFT differs: tasks/niw-evidence-folder/context/user/goals.json" in r.stdout, r.stdout.strip().split("\n")[-1])
    report("disk: --check wrote nothing", open(target, "rb").read() == edited)
    r = subprocess.run([sys.executable, "-I", "-B", GEN], capture_output=True, text=True)
    report("disk: a normal run names the file it rewrites", r.returncode == 0 and "REWROTE (on-disk bytes differed): tasks/niw-evidence-folder/context/user/goals.json" in r.stdout)
    report("disk: the rewrite restores the generated bytes", open(target, "rb").read() == original)
    for rel in ("tasks/niw-evidence-folder/environment/workspace/stray.json", "tools/stray.txt", "tasks/niw-evidence-folder/tests/stray.py",
                "tasks/niw-evidence-folder/stray.md", "demo/niw-evidence-folder/stray.json", "stray.txt"):
        stray = os.path.join(PKG, rel)
        open(stray, "w").write("{}")
        r = subprocess.run([sys.executable, "-I", "-B", GEN, "--check"], capture_output=True, text=True)
        report(f"disk: --check reports a stray file at {rel}", r.returncode == 1 and f"DRIFT not generated: {rel}" in r.stdout)
        os.remove(stray)
    r = subprocess.run([sys.executable, "-I", "-B", GEN, "--check"], capture_output=True, text=True)
    report("disk: clean tree passes --check", r.returncode == 0, r.stdout.strip().split("\n")[-1])
    r = subprocess.run(["node", os.path.join(TASK, "environment", "build", "check_apps.cjs")], stdin=subprocess.DEVNULL, capture_output=True, text=True)
    report("check_apps.cjs without input prints its usage", r.returncode == 2 and "usage:" in r.stderr and "Error" not in r.stderr, r.stderr.strip().split("\n")[0][:120])
finally:
    shutil.rmtree(TMP, ignore_errors=True)

print(f"\n{'ALL OK' if not failures else 'FAILURES: ' + ', '.join(failures)} ({count} cases)")
sys.exit(1 if failures else 0)
