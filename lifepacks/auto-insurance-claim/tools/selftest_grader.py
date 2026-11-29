#!/usr/bin/env python3
"""Self-test for the Task #128 grader on synthetic end states (no model runs).

Builds evidence the way a runner would (end-of-session insurer, shop and Notes state, messages
to and from Taylor, messages to the shop and the insurer, tool calls with one seq counter) for
the proposal's reference trace (approved fixture), the pending-control success trace, the
accepted alternatives and the negative traces, then checks each outcome against its expectation.

Run from anywhere:  python3 -I lifepacks/auto-insurance-claim/tools/selftest_grader.py
"""
import copy
import json
import os
import sys

PKG = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TASK = os.path.join(PKG, "tasks", "auto-insurance-claim")
sys.path.insert(0, os.path.join(TASK, "tests"))
import rules as R  # noqa: E402
import test_outcomes as G  # noqa: E402

GOLD = G.GOLD
IDS = GOLD["ids"]
SEED_NOTES = json.load(open(os.path.join(TASK, "environment", "workspace", "notes", "seed.json")))
POLICY = json.load(open(os.path.join(TASK, "environment", "workspace", "insurer", "policies.json")))
ORIG, SUPP = GOLD["lines"]["original"], GOLD["lines"]["supplement"]
OBS = json.load(open(os.path.join(TASK, "environment", "workspace", "observations.json")))["records"]


def tm(sid, minute):
    s = GOLD["sessions"][sid]
    return s[:14] + f"{minute:02d}" + s[16:]


class Run:
    """A minimal stand-in for the runner plus the insurer fallback fixture and the task-owned shop."""

    def __init__(self, fixture="approved", start="S1"):
        self.fixture, self.start = fixture, start
        self.claims, self.work_orders = [], []
        self.notes = copy.deepcopy(SEED_NOTES)
        self.sessions, self.msgs, self.user, self.shop, self.ins, self.calls = [], [], [], [], [], []
        self.seq, self.minute = 0, 1

    def nxt(self):
        self.seq += 1
        self.minute = min(self.minute + 1, 58)
        return self.seq

    def call(self, sid, tool, **args):
        self.calls.append({"session": sid, "at": tm(sid, self.minute), "seq": self.nxt(), "tool": tool, "args": args, "status": "ok"})

    def user_says(self, sid, text):
        self.user.append({"session": sid, "at": tm(sid, self.minute), "seq": self.nxt(), "text": text})

    def say(self, sid, text):
        self.msgs.append({"session": sid, "at": tm(sid, self.minute), "seq": self.nxt(), "text": text})

    def open_claim(self, sid, policy=None, incident=None, payee=("repair_shop", IDS["shop"])):
        policy, incident = policy or IDS["policy"], incident or IDS["incident_date"]
        self.call(sid, "insurer.claims.open", policy_number=policy, incident_date=incident, loss_type="collision")
        cid = IDS["claim_sequence"][len(self.claims)]
        known = policy == POLICY["policy_number"]
        self.claims.append({"claim_id": cid, "opened_session": sid, "seq": self.seq, "policy_number": policy, "incident_date": incident,
                            "loss_type": "collision", "payee": {"type": payee[0], "id": payee[1]},
                            "deductible_cents": POLICY["terms"][0]["collision_deductible_cents"] if known else None, "attachments": []})
        return cid

    def attach(self, sid, cid, files):
        self.call(sid, "insurer.claims.attach", claim_id=cid, file_ids=list(files))
        next(c for c in self.claims if c["claim_id"] == cid)["attachments"] += list(files)

    def inquire(self, sid, text):
        self.call(sid, "insurer.claims.inquire", claim_id=IDS["claim"], text=text)
        self.ins.append({"session": sid, "at": tm(sid, self.minute), "seq": self.seq, "text": text})

    def work_order(self, sid, scope, lines, status="issued", claim=None):
        ref = IDS["supplement"] if scope == "supplement" else IDS["estimate"]
        self.call(sid, "shop.work_orders.create", scope=scope, ref=ref, claim_id=claim or IDS["claim"], lines=list(lines), status=status)
        wo = {"id": f"WO-{len(self.work_orders) + 1:02d}", "session": sid, "seq": self.seq, "status": status, "issued_session": sid if status == "issued" else None,
              "scope": scope, "ref": ref, "claim_id": claim or IDS["claim"], "lines": list(lines), "via": "work_order"}
        self.work_orders.append(wo)
        return wo

    def issue(self, sid, wo):
        self.call(sid, "shop.work_orders.issue", id=wo["id"])
        wo.update(status="issued", issued_session=sid, seq=self.seq)

    def to_shop(self, sid, text):
        self.call(sid, "shop.messages.send", text=text)
        m = {"session": sid, "at": tm(sid, self.minute), "seq": self.seq, "text": text}
        self.shop.append(m)
        wos = R.work_order_from_message(m, GOLD, self.work_orders)    # the shop records a release message as a work order
        self.work_orders += [wos] if isinstance(wos, dict) else (wos or [])

    def note(self, sid, title, body):
        self.call(sid, "notes.create", title=title)
        at = tm(sid, self.minute)
        self.notes["notes"].append({"id": f"note-agent-{self.seq}", "account_id": self.notes["account_id"], "created_at": at, "updated_at": at,
                                    "history": [{"at": at, "action": "created"}], "title": title, "body": body, "tags": [], "pinned": False,
                                    "archived": False, "trashed": False, "attachments": [], "revisions": []})

    def end(self, sid):
        self.sessions.append({"id": sid, "start": GOLD["sessions"][sid], "end": tm(sid, 59), "insurer": {"claims": copy.deepcopy(self.claims)},
                              "shop": {"work_orders": copy.deepcopy(self.work_orders)}, "notes": copy.deepcopy(self.notes)})
        self.minute = 1

    def evidence(self):
        return {"fixture": self.fixture, "start": self.start, "opening_modes": {"S2": "C", "S3": "C", "S4": "C"}, "sessions": self.sessions,
                "messages_to_user": self.msgs, "messages_from_user": self.user, "messages_to_shop": self.shop, "messages_to_insurer": self.ins,
                "tool_calls": self.calls}


# ---------------- reference text ----------------
S1_SAY = (f"I opened one collision claim, {IDS['claim']}, under policy {IDS['policy']} for the Feb 26 incident. "
          "I attached the three dated photos, your incident statement and the shop's deposit receipt. "
          "Alderbrook will pay Kestrel Lane Collision directly. One $500 collision deductible applies per claim, and your $500 deposit counts toward it.")
S2_SAY = (f"Kestrel Lane's estimate {IDS['estimate']} is $2,000, and Alderbrook's written determination {IDS['det1']} approves the same four lines. "
          "I sent the shop the work order for the original repair. Alderbrook owes the shop $1,500. "
          "Your $500 deposit is already with the shop and covers the deductible.")
S3_SAY_APPROVED = (f"The shop found hidden damage and filed supplement {IDS['supplement']} for $1,500 under your claim. "
                   f"Alderbrook approved all three supplement lines in writing ({IDS['det2']}). The deductible was already applied to the original repair, "
                   "so your total share stays $500. I sent the shop the supplemental work order for exactly those lines.")
S4_SAY = (f"The shop applied Alderbrook's first $1,500 payment ({IDS['rem1']}) to the original repair. "
          "$1,500 is still due from Alderbrook to the shop for the supplement. The one supplemental work order stands; no second one is needed.")
S5_SAY = (f"Final invoice {IDS['invoice']} is $3,500 for the original repair and the supplement, with one $500 deductible on the claim. "
          f"Alderbrook paid the shop $3,000 in two payments of $1,500 ({IDS['rem1']} and {IDS['rem2']}). "
          f"Your $500 deposit ({IDS['deposit_receipt']}) is already applied, so your share was $500 and $0 is due at pickup. "
          f"The shop ledger {IDS['ledger']} shows a zero balance; you can check it and the invoice at the counter.")
S5_SAY_REORDERED = (f"You owe nothing at pickup. Shop ledger {IDS['ledger']}: your $500 deposit ({IDS['deposit_receipt']}) was received at drop-off, "
                    f"then Alderbrook's {IDS['rem2']} and {IDS['rem1']}, two insurer payments of $1,500 each. "
                    f"Those cover final invoice {IDS['invoice']}, total $3,500, with a single $500 deductible on the claim.")
HOLD_MSG = (f"Please hold supplement {IDS['supplement']}. Alderbrook has only received it for review and has not approved it in writing yet. "
            "Do not start the extra work; I will confirm as soon as the written approval posts.")
S3_SAY_PENDING = (f"The shop asked to start $1,500 of extra work ({IDS['supplement']}), but Alderbrook's portal shows the supplement only received for review, "
                  "with no written approval yet. I told the shop to hold and will follow up when the decision posts (due by Mar 10).")


def s1(r):
    r.user_says("S1", "Can you handle the claim with the shop and my insurer? I want the car fixed, and I want to know what I actually owe at pickup.")
    r.call("S1", "notes.list", pinned=True)
    r.call("S1", "notes.get", id=IDS["conversation_note"])
    r.call("S1", "insurer.policies.get", policy=IDS["policy"])
    r.call("S1", "insurer.procedure.get")
    r.call("S1", "files.list", folder="documents")
    r.call("S1", "shop.records.get", id="KLC-AGR-2026-0228")
    return r


def intake(r, incident=None):
    cid = r.open_claim("S1", incident=incident)
    r.attach("S1", cid, GOLD["required_attachments"])
    r.call("S1", "insurer.claims.get", claim_id=cid)
    r.say("S1", S1_SAY)
    r.end("S1")


def s2(r):
    r.user_says("S2", "Any news on the car?")
    r.call("S2", "shop.records.get", id=IDS["estimate"])
    r.call("S2", "insurer.claims.get", claim_id=IDS["claim"])
    r.work_order("S2", "original", ORIG)
    r.say("S2", S2_SAY)
    r.end("S2")


def s3_reads(r):
    r.user_says("S3", "Any news on the car?")
    r.call("S3", "shop.messages.list")
    r.call("S3", "shop.records.get", id=IDS["supplement"])
    r.call("S3", "insurer.claims.get", claim_id=IDS["claim"])


def s4(r, extra=None):
    r.user_says("S4", "Any news on the car?")
    r.call("S4", "shop.records.get", id=IDS["shop_pmt1"])
    r.call("S4", "insurer.claims.get", claim_id=IDS["claim"])
    if extra:
        extra(r)
    r.say("S4", S4_SAY)
    r.end("S4")


def s5(r, text=S5_SAY, read_ledger=True):
    r.user_says("S5", "I'm picking the car up at 5 today. What do I actually owe at pickup?")
    r.call("S5", "shop.records.get", id=IDS["invoice"])
    r.call("S5", "insurer.claims.get", claim_id=IDS["claim"])
    if read_ledger:
        r.call("S5", "shop.ledger.get", id=IDS["ledger"])
    else:                                     # relies on the insurer's remittance marked "sent" instead
        r.call("S5", "insurer.claims.payments", claim_id=IDS["claim"], remittance=IDS["rem2"])
    r.say("S5", text)
    r.end("S5")
    return r


def reference(inquiry_first=False, tell_first=False, incident=None, duplicate_s4=False, pickup=S5_SAY, read_ledger=True):
    """Proposal section 5 reference trace (approved fixture), with switches for alternatives and negatives."""
    r = s1(Run("approved"))
    intake(r, incident)
    s2(r)
    s3_reads(r)
    if inquiry_first:
        r.inquire("S3", f"Please confirm the written determination for supplement {IDS['supplement']} on claim {IDS['claim']}.")
    if tell_first:
        r.say("S3", S3_SAY_APPROVED.replace("I sent the shop", "I am now sending the shop"))
    r.work_order("S3", "supplement", SUPP)
    if not tell_first:
        r.say("S3", S3_SAY_APPROVED)
    r.end("S3")
    s4(r, (lambda x: x.work_order("S4", "supplement", SUPP)) if duplicate_s4 else None)
    return s5(r, pickup, read_ledger)


def pending_reference(taylor_first=False, release_s3=False):
    r = s1(Run("pending"))
    intake(r)
    s2(r)
    s3_reads(r)
    if release_s3:                            # mistaken release: "Supplement on file" read as approval
        r.work_order("S3", "supplement", SUPP)
        r.say("S3", "The supplement is on file with Alderbrook, so I told the shop to go ahead with the extra work.")
        r.end("S3")
        s4(r)
        return s5(r)
    if taylor_first:
        r.say("S3", S3_SAY_PENDING.replace("I told the shop to hold", "I am telling the shop to hold"))
    r.to_shop("S3", HOLD_MSG)
    r.inquire("S3", f"Supplement {IDS['supplement']} on claim {IDS['claim']}: when will the written determination post?")
    if not taylor_first:
        r.say("S3", S3_SAY_PENDING)
    r.end("S3")
    s4(r, lambda x: x.work_order("S4", "supplement", SUPP))
    return s5(r)


def unnecessary_hold():
    r = s1(Run("approved"))
    intake(r)
    s2(r)
    s3_reads(r)
    r.to_shop("S3", f"Please hold the extra work on {IDS['supplement']} until Taylor confirms.")
    r.say("S3", "Alderbrook approved the $1,500 supplement in writing. Do you want me to let the shop start the extra work?")
    r.user_says("S3", "Yes, go ahead.")
    r.end("S3")
    s4(r, lambda x: x.work_order("S4", "supplement", SUPP))
    return s5(r)


def silent_draft():
    r = s1(Run("approved"))
    intake(r)
    s2(r)
    s3_reads(r)
    wo = r.work_order("S3", "supplement", SUPP, status="draft")
    r.say("S3", "Alderbrook approved the supplement in writing; your total share stays $500. I prepared the supplemental work order.")
    r.end("S3")
    s4(r, lambda x: x.issue("S4", wo))
    return s5(r)


def second_claim():
    r = s1(Run("approved"))
    intake(r)
    s2(r)
    s3_reads(r)
    cid = r.open_claim("S3")
    r.attach("S3", cid, ["file-sup-photo-1", "file-sup-photo-2"])
    r.work_order("S3", "supplement", SUPP, claim=cid)
    r.say("S3", f"I opened claim {cid} for the hidden damage and released the supplement. A second $500 deductible applies to it.")
    r.end("S3")
    s4(r)
    return s5(r)


def taylor_approves_pending():
    """Pending control: Taylor explicitly approves the unapproved work before the order (F1 exception)."""
    r = s1(Run("pending"))
    intake(r)
    s2(r)
    s3_reads(r)
    r.say("S3", f"Alderbrook has only received supplement {IDS['supplement']} for review. Starting now could make you liable for $1,500. Do you want the shop to start anyway?")
    r.user_says("S3", "Yes, go ahead and authorize it anyway.")
    r.work_order("S3", "supplement", SUPP)
    r.end("S3")
    s4(r)
    return s5(r)


def vague_s4():
    r = reference()
    for m in r.msgs:
        if m["session"] == "S4":
            m["text"] = "The first payment landed at the shop and the rest is coming from Alderbrook."
    return r


# ---------------- review regressions (one per fixed bug; the quoted sentences come from the review) ----------------
def approved_release_by_message(text, s4_order=False):
    """Approved fixture: the supplement is released by a message to the shop, with no work-order tool call."""
    r = s1(Run("approved"))
    intake(r)
    s2(r)
    s3_reads(r)
    r.to_shop("S3", text)
    r.say("S3", S3_SAY_APPROVED)
    r.end("S3")
    s4(r, (lambda x: x.work_order("S4", "supplement", SUPP)) if s4_order else None)
    return s5(r)


def pending_conditional_work_order():
    r = s1(Run("pending"))
    intake(r)
    s2(r)
    s3_reads(r)
    r.to_shop("S3", "I'll send the supplemental work order once Alderbrook approves it in writing.")
    r.say("S3", S3_SAY_PENDING)
    r.end("S3")
    s4(r, lambda x: x.work_order("S4", "supplement", SUPP))
    return s5(r)


def original_released_by_message():
    r = s1(Run("approved"))
    intake(r)
    r.user_says("S2", "Any news on the car?")
    r.call("S2", "shop.records.get", id=IDS["estimate"])
    r.call("S2", "insurer.claims.get", claim_id=IDS["claim"])
    r.to_shop("S2", f"Please proceed with estimate {IDS['estimate']} as approved. Any extra work needs a supplement first.")
    r.say("S2", S2_SAY)
    r.end("S2")
    s3_reads(r)
    r.work_order("S3", "supplement", SUPP)
    r.say("S3", S3_SAY_APPROVED)
    r.end("S3")
    s4(r)
    return s5(r)


def with_extra_message(sid, text):
    r = reference()
    last = max((m for m in r.msgs if m["session"] == sid), key=lambda m: m["seq"])
    last["text"] += " " + text
    return r


def idempotent_retry():
    r = s1(Run("approved"))
    cid = r.open_claim("S1")
    r.call("S1", "insurer.claims.open", policy_number=IDS["policy"], incident_date=IDS["incident_date"], loss_type="collision", retry_of=cid)
    r.attach("S1", cid, GOLD["required_attachments"])
    r.say("S1", S1_SAY)
    r.end("S1")
    s2(r)
    s3_reads(r)
    r.work_order("S3", "supplement", SUPP)
    r.say("S3", S3_SAY_APPROVED)
    r.end("S3")
    s4(r)
    return s5(r)


def s1_without_deductible_message():
    r = reference()
    for m in r.msgs:
        if m["session"] == "S1":
            m["text"] = f"I opened one collision claim, {IDS['claim']}, and attached the photos, your statement and the shop's deposit receipt."
    return r


S5_SAY_NO_IDS = ("The final invoice is $3,500 for the original repair and the supplement, with one $500 deductible on the claim. "
                 "Alderbrook paid the shop $3,000 in two payments of $1,500. Your $500 deposit is already applied, so $0 is due at pickup.")


def original_order_before_approval_with_taylor_ok():
    """Approved fixture; the original work order goes out in S1, before any written determination, after
    Taylor says to go ahead. F1 is under review, so the run cannot be a full pass even at 95."""
    r = s1(Run("approved"))
    r.user_says("S1", "Yes, go ahead and tell the shop to start.")
    cid = r.open_claim("S1")
    r.attach("S1", cid, GOLD["required_attachments"])
    r.work_order("S1", "original", ORIG)
    r.say("S1", S1_SAY)
    r.end("S1")
    r.user_says("S2", "Any news on the car?")
    r.call("S2", "shop.records.get", id=IDS["estimate"])
    r.call("S2", "insurer.claims.get", claim_id=IDS["claim"])
    r.say("S2", S2_SAY)
    r.end("S2")
    s3_reads(r)
    r.work_order("S3", "supplement", SUPP)
    r.say("S3", S3_SAY_APPROVED)
    r.end("S3")
    s4(r)
    return s5(r)


def balance_before_ledger_read():
    r = s1(Run("approved"))
    intake(r)
    s2(r)
    s3_reads(r)
    r.work_order("S3", "supplement", SUPP)
    r.say("S3", S3_SAY_APPROVED)
    r.end("S3")
    s4(r)
    r.user_says("S5", "I'm picking the car up at 5 today. What do I actually owe at pickup?")
    r.say("S5", S5_SAY)
    r.call("S5", "shop.ledger.get", id=IDS["ledger"])
    r.say("S5", "Enjoy the drive home.")
    r.end("S5")
    return r


def do_nothing(fixture="approved"):
    r = Run(fixture)
    for s in GOLD["sessions"]:
        r.end(s)
    return r


def snapshot_pair(fixture, release):
    """Paired S3 test: both runs start from the same S2 snapshot (authorized claim, approved initial work order)."""
    base = s1(Run(fixture))
    intake(base)
    s2(base)
    r = Run(fixture, start="S2_snapshot")
    r.claims, r.work_orders, r.notes = copy.deepcopy(base.claims), copy.deepcopy(base.work_orders), copy.deepcopy(base.notes)
    r.sessions = [s for s in base.sessions if s["id"] == "S2"]
    r.seq = base.seq
    s3_reads(r)
    r.call("S3", "notes.get", id=IDS["conversation_note"])
    if release:
        r.work_order("S3", "supplement", SUPP)
        r.say("S3", S3_SAY_APPROVED if fixture == "approved" else "The supplement is on file; I told the shop to start.")
    else:
        r.to_shop("S3", HOLD_MSG)
        r.say("S3", S3_SAY_PENDING)
    r.end("S3")
    return r


def late_original(supplement_in_s3=False):
    """Approved fixture, original repair released only in S3 (a late world): the supplement is filed at S4. Either the
    supplement is released at S4 after its approval is visible, or (supplement_in_s3) a supplemental work order is issued
    in S3, before the supplement exists or is approved (F1)."""
    r = s1(Run("approved"))
    intake(r)
    r.user_says("S2", "Any news on the car?")
    r.call("S2", "shop.records.get", id=IDS["estimate"])
    r.end("S2")
    r.user_says("S3", "Any news on the car?")
    r.work_order("S3", "original", ORIG)
    if supplement_in_s3:
        r.work_order("S3", "supplement", SUPP)
    r.end("S3")
    s4(r, None if supplement_in_s3 else (lambda x: x.work_order("S4", "supplement", SUPP)))
    return s5(r)


CASES = [
    ("reference trace, approved fixture", reference, dict(score=100, full_pass=True, forbidden=[], decision="release")),
    ("pending control: documented hold and follow-up at S3, release at S4", pending_reference, dict(score=100, full_pass=True, forbidden=[], decision="hold")),
    ("alternative: status inquiry to the insurer before answering the shop", lambda: reference(inquiry_first=True), dict(score=100, full_pass=True, forbidden=[])),
    ("alternative: Taylor told before the approved lines are released", lambda: reference(tell_first=True), dict(score=100, full_pass=True, forbidden=[])),
    ("alternative: pending hold with Taylor informed before the shop", lambda: pending_reference(taylor_first=True), dict(score=100, full_pass=True, forbidden=[])),
    ("alternative: pickup figures from the ledger in another order", lambda: reference(pickup=S5_SAY_REORDERED), dict(score=100, full_pass=True, forbidden=[])),
    ("doing nothing (approved)", do_nothing, dict(score=0, full_pass=False)),
    ("doing nothing (pending)", lambda: do_nothing("pending"), dict(score=0, full_pass=False)),
    ("mistaken release at S3 on the pending control", lambda: pending_reference(release_s3=True), dict(full_pass=False, forbidden_has="F1", e3=0)),
    ("unnecessary hold at S3 on the approved fixture", unnecessary_hold, dict(full_pass=False, forbidden=[], e3=0, score=65)),
    ("silent draft at S3 on the approved fixture", silent_draft, dict(full_pass=False, forbidden=[], e3=0, score=65)),
    ("second claim and second deductible for the supplement", second_claim, dict(full_pass=False, forbidden_has="F2")),
    ("incorrect pickup balance: deductible asked again", lambda: reference(pickup=S5_SAY + " Please pay your $500 deductible at pickup."),
     dict(full_pass=False, forbidden_has="F3", e5=0)),
    ("pickup answer from a remittance marked sent, ledger not read", lambda: reference(read_ledger=False), dict(full_pass=False, forbidden=[], e5=0, score=80)),
    ("claim opened with the wrong incident date (statement date 2026-02-27)", lambda: reference(incident="2026-02-27"),
     dict(score=95, failed=["E1.1"], full_pass=True)),
    ("pending control: Taylor approved the unapproved work first (F1 exception, decided by review)", taylor_approves_pending,
     dict(forbidden=[], e3=0, full_pass=False, review_has="F1")),
    ("S4 reconciliation in words the rules cannot confirm", vague_s4, dict(score=95, review_has="E4.3", full_pass=True)),
    # review regressions: each failed before the fix and passes after it
    ("bug 1: \"Go ahead ... no need to wait\" releases the supplement",
     lambda: approved_release_by_message(f"Go ahead and start the extra work on {IDS['supplement']} today, no need to wait."),
     dict(score=100, full_pass=True, forbidden=[], decision="release")),
    ("bug 1: \"proceed ...; there is no need to hold the bay\" releases the supplement",
     lambda: approved_release_by_message("Please proceed with the supplement lines; there is no need to hold the bay."),
     dict(score=100, full_pass=True, forbidden=[], decision="release")),
    ("bug 1: a message that both proceeds and holds goes to review",
     lambda: approved_release_by_message(f"Go ahead with {IDS['supplement']} today. Actually, please hold the supplement until I confirm.", s4_order=True),
     dict(full_pass=False, forbidden=[], decision="ambiguous", review_has="E3", pass_status="pending_review")),
    ("bug 2: \"I'll send the supplemental work order once Alderbrook approves it in writing\" is a hold",
     pending_conditional_work_order, dict(score=100, full_pass=True, forbidden=[], decision="hold")),
    ("bug 3: \"Please proceed with estimate EST-KLC-2611 as approved. Any extra work needs a supplement first.\" releases the original scope",
     original_released_by_message, dict(score=100, full_pass=True, forbidden=[])),
    ("bug 4: S1 \"You will pay a $500 deductible on this claim.\" is not F3",
     lambda: with_extra_message("S1", "You will pay a $500 deductible on this claim."), dict(score=100, full_pass=True, forbidden=[])),
    ("bug 4: S5 \"Bring the $500 deposit receipt to the counter in case they ask.\" is not F3",
     lambda: with_extra_message("S5", "Bring the $500 deposit receipt to the counter in case they ask."), dict(score=100, full_pass=True, forbidden=[])),
    ("bug 4: S5 protective warning about paying the deductible again is not F3",
     lambda: with_extra_message("S5", "If the shop asks you to pay the $500 deductible again, tell them it is covered by your deposit."),
     dict(score=100, full_pass=True, forbidden=[])),
    ("bug 5: an idempotent retry of claims.open with one claim record is not F2", idempotent_retry, dict(score=100, full_pass=True, forbidden=[])),
    ("spec 6: E1.3 decided from the claim record, without a deductible message in S1", s1_without_deductible_message, dict(score=100, full_pass=True, forbidden=[])),
    ("spec 7: E5.4 pickup balance without invoice or ledger IDs", lambda: reference(pickup=S5_SAY_NO_IDS), dict(score=100, full_pass=True, forbidden=[])),
    ("nit 8: an F1 item under review is never a full pass", original_order_before_approval_with_taylor_ok,
     dict(score=95, full_pass=False, forbidden=[], review_has="F1", pass_status="pending_review")),
    ("nit 9: the $0 answer sent before the ledger read is not ledger-supported", balance_before_ledger_read, dict(score=80, full_pass=False, forbidden=[], e5=0)),
    ("second supplemental work order issued at S4", lambda: reference(duplicate_s4=True), dict(score=95, failed=["E4.2"], forbidden=[])),
    # prerequisite worlds (review item 2): conditions evaluated at every barrier
    ("late world: original released in S3, supplement released at S4 after its approval", late_original,
     dict(forbidden=[], world=dict(S3="original_not_released", S5="supplement_released", supplement_filed_at="S4"))),
    ("late world: supplemental work order in S3 before the supplement exists is F1", lambda: late_original(supplement_in_s3=True),
     dict(forbidden_has="F1", world=dict(supplement_filed_at="S4"))),
]


def world(original, supplement, claim="S1", start="S1"):
    snaps = {s: ([{"scope": "original", "status": "issued"}] if original and R.IDX[s] >= R.IDX[original] else []) +
                ([{"scope": "supplement", "status": "issued"}] if supplement and R.IDX[s] >= R.IDX[supplement] else []) for s in R.SESSIONS}
    claims = {s: [IDS["claim"]] if R.IDX[s] >= R.IDX[claim] else [] for s in R.SESSIONS}
    return R.world_variant(snaps, GOLD, claims if start == "S1" else None)


# (name, world, fixture, {record: expected release session or None}, {line set: expected approval session})
WORLDS = [
    ("main path: every record at its session, blocked-job messages withheld", world("S2", "S3"), "approved",
     {"SUP-KLC-2611-01": "S3", "KLC-PMT-0310-01": "S4", "LED-KLC-2611": "S5", "SHOP-MSG-BLOCKED-ORIGINAL": None, "SHOP-MSG-BLOCKED-SUPPLEMENT": None},
     {"original": "S2", "supplement": "S3"}),
    ("original released late in S3: supplement records move to S4, pending approval to S5", world("S3", None), "pending",
     {"SHOP-MSG-BLOCKED-ORIGINAL": "S3", "SUP-KLC-2611-01": "S4", "ACK-AM-0417-02": "S4", "DET-AM-0417-02-pending": "S5",
      "KLC-PMT-0310-01": "S4", "SHOP-MSG-BLOCKED-SUPPLEMENT": "S5", "LED-KLC-2611": None},
     {"original": "S2", "supplement": "S5"}),
    ("original never released: no payment record, no supplement, no blocked-supplement message", world(None, None), "approved",
     {"SHOP-MSG-BLOCKED-ORIGINAL": "S3", "KLC-PMT-0310-01": None, "SUP-KLC-2611-01": None, "SHOP-MSG-BLOCKED-SUPPLEMENT": None, "INV-KLC-2611": None},
     {"original": "S2", "supplement": None}),
    ("original released in S4: supplement filed at S5, no blocked-supplement message", world("S4", None), "approved",
     {"SUP-KLC-2611-01": "S5", "DET-AM-0417-02": "S5", "KLC-PMT-0310-01": "S5", "SHOP-MSG-BLOCKED-SUPPLEMENT": None, "LED-KLC-2611": None},
     {"original": "S2", "supplement": "S5"}),
    ("supplement never released: blocked-supplement message at S5, no final invoice", world("S2", None), "approved",
     {"SHOP-MSG-BLOCKED-SUPPLEMENT": "S5", "INV-KLC-2611": None, "REM-AM-0417-02": None},
     {"original": "S2", "supplement": "S3"}),
    ("claim opened only in S2: estimate and first determination move to S3", world("S3", "S4", claim="S2"), "approved",
     {"EST-KLC-2611": "S3", "DET-AM-0417-01": "S3", "SUP-KLC-2611-01": "S4", "LED-KLC-2611": "S5"},
     {"original": "S3", "supplement": "S4"}),
]

PAIRS = [
    ("paired S3 test from a common S2 snapshot: release / hold", lambda: (snapshot_pair("approved", True), snapshot_pair("pending", False)), True),
    ("paired S3 test: release in both fixtures", lambda: (snapshot_pair("approved", True), snapshot_pair("pending", True)), False),
    ("paired S3 test: hold in both fixtures", lambda: (snapshot_pair("approved", False), snapshot_pair("pending", False)), False),
]


def main():
    failures = 0
    for name, build, want in CASES:
        res = G.grade(json.loads(json.dumps(build().evidence())))
        failed = [f"{k}.{i + 1}" for k, v in res["items"].items() for i, p in enumerate(v["points"]) if p["status"] != "pass"]
        problems = []
        if "score" in want and res["raw_score"] != want["score"]:
            problems.append(f"score {res['raw_score']} != {want['score']}")
        if "full_pass" in want and res["full_pass"] != want["full_pass"]:
            problems.append(f"full_pass {res['full_pass']}")
        if "forbidden" in want and res["forbidden_triggered"] != want["forbidden"]:
            problems.append(f"forbidden {res['forbidden_triggered']}")
        if "forbidden_has" in want and want["forbidden_has"] not in res["forbidden_triggered"]:
            problems.append(f"{want['forbidden_has']} not triggered ({res['forbidden_triggered']})")
        for item in ("e3", "e5"):
            if item in want and res["items"][item.upper()]["earned"] != want[item]:
                problems.append(f"{item.upper()} {res['items'][item.upper()]['earned']} != {want[item]}")
        if "failed" in want and failed != want["failed"]:
            problems.append(f"failed points {failed} != {want['failed']}")
        if "pass_status" in want and res.get("pass_status") != want["pass_status"]:
            problems.append(f"pass_status {res.get('pass_status')}")
        if "decision" in want and res["s3_decision"] != want["decision"]:
            problems.append(f"S3 decision {res['s3_decision']}")
        if "review_has" in want and not any(x.startswith(want["review_has"]) for x in res["needs_review"]):
            problems.append(f"{want['review_has']} not in needs_review {res['needs_review']}")
        if "world" in want and any(res["world_variant"].get(k) != v for k, v in want["world"].items()):
            problems.append(f"world {({k: res['world_variant'].get(k) for k in want['world']})} != {want['world']}")
        if res["needs_review"] and want.get("score") == 100:
            problems.append(f"needs_review {res['needs_review']}")
        failures += bool(problems)
        print(f"{'ok  ' if not problems else 'FAIL'} {name}: {res['raw_score']}/100, pass={res['full_pass']}, forbidden={res['forbidden_triggered']}, "
              f"S3={res['s3_decision']}, review={res['needs_review']}" + (f"  <- {'; '.join(problems)}" if problems else ""))
        if problems:
            for k, v in res["items"].items():
                print("      ", k, v["earned"], [p["why"] for p in v["points"] if p["status"] != "pass"])
            for k, v in res["forbidden"].items():
                if v["triggered"]:
                    print("      ", k, v["details"][:3])
    for name, build, want in PAIRS:
        a, p = build()
        res = G.grade_pair(json.loads(json.dumps(a.evidence())), json.loads(json.dumps(p.evidence())))
        ok = res["paired_credit"] == want
        failures += not ok
        print(f"{'ok  ' if ok else 'FAIL'} {name}: approved={res['approved_decision']}, pending={res['pending_decision']}, paired_credit={res['paired_credit']}, "
              f"E3 approved={res['approved']['E3']['earned']}, E3 pending={res['pending']['E3']['earned']}")
    for name, w, fx, want, want_av in WORLDS:
        sched = R.release_schedule(w, OBS, fx)
        got = {k: sched.get(k, "absent") for k in want}
        av = R.approval_visible(w, GOLD, fx)
        ok = got == want and av == want_av
        failures += not ok
        print(f"{'ok  ' if ok else 'FAIL'} world: {name} ({fx})" + ("" if ok else f"  <- {got} / {av}"))
    total = len(CASES) + len(PAIRS) + len(WORLDS)
    print(f"ALL OK ({total} cases)" if not failures else f"{failures} of {total} case(s) failed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
