'use strict';
// Generates Casefold's delivery dataset (plan section 4, "Synthetic data and assets"): 2025-01-01 to
// 2026-12-31, fully synthetic, one firm and one client per family, each family one App instance within the
// runtime's 64 assets and 1 MiB decoded.
//   tax-intake            Harbor & Pine CPAs and Rowan Ellery: the 2024 tax year (January to April 2025, then
//                         closed), quarterly estimate requests in 2025 and 2026, the 2025 tax year (January to
//                         April 2026, with a corrected statement and a replacement) and an extension later in 2026
//   immigration-evidence  Calder Row Immigration Counsel and Wen Lin: a visa extension early in 2025, a petition
//                         from mid-2025 and an evidence request cycle in 2026 under archive_only, then an
//                         adjustment-of-status case open at the window's end
//   baseline              Maple Court Rentals and Sam Ortiz: a lease application in 2025 and its renewal in
//                         2026, with the tenant file in between
//
// The history is not written as records. An authored agenda of firm events and client steps runs in time order
// through Casefold's own handleTool and applyEvent (scripts/lib/history.cjs), so every record is one Casefold
// could have produced, with its seq and event ID, and the state passes validateSeed after every step. Each step
// is logged in <family>/actions.json; the documents are written to <family>/files/. The agenda is authored, not
// drawn at random; the one seeded part is the documents' body text (scripts/lib/documents.cjs, SEED), so the
// output is the same on every run.
//
// Mail delivery history (decisions 54 and 56). While a family's notices are on, Infra's publisher ran a few
// minutes after each notice was queued and recorded the receiver result with casefold.notice.delivery_recorded
// (event ID dlv-<notice ID>, as src/publisher.cjs records it). Most results are committed to the client's Mail
// account, with the receiver event ID Messaging derives for that message; DELIVERY_EXCEPTIONS lists the few that
// were not. Notices queued from PUBLISHER_PAUSE (2026-12-01 00:00 in the firm's time zone) have no result: the
// authored history has no publisher run after that, so they stay pending_delivery at the window's end and a
// task cut late in the window still has notices to deliver. A cut made with scripts/select-history.cjs carries
// the delivery state as of the cut: a result recorded after the cut has not happened, so its notice is pending.
//   node scripts/generate-dataset.cjs          (write datasets/)
//   node scripts/generate-dataset.cjs --check  (fail if any regenerated file differs, byte for byte, or if a
//                                               family's files/ holds a file the generator does not write)
const crypto = require('node:crypto');
const H = require('./lib/history.cjs');
const { document, png, SEED } = require('./lib/documents.cjs');
const PDF = 'application/pdf', PNG = 'image/png';
const WINDOW = ['2025-01-01', '2026-12-31'];
// Each family's window, in its firm's time zone: from 2025-01-01 00:00 to 2026-12-31 23:59 local time, and the
// middle of the window (2026-06-30 23:59 local), where the consistency check also cuts.
const ZONES = { 'tax-intake': 'America/Los_Angeles', 'immigration-evidence': 'America/Denver', baseline: 'America/Los_Angeles' };
const windowOf = name => { const { local } = H.zoned(ZONES[name]); return { start: local(2025, 1, 1, 0, 0), end: local(2026, 12, 31, 23, 59), mid: local(2026, 6, 30, 23, 59) }; };
const ENDS = Object.fromEntries(Object.keys(ZONES).map(n => [n, windowOf(n).end]));
const MIDS = Object.fromEntries(Object.keys(ZONES).map(n => [n, windowOf(n).mid]));
const PUBLISHER_PAUSE = Object.fromEntries(Object.keys(ZONES).map(n => [n, H.zoned(ZONES[n]).local(2026, 12, 1, 0, 0)]));
// The notices whose publish did not commit, with the Messaging result and code. A rejected publish changed
// nothing in Mail (recipient_not_authorized: the client's Mail grant was not in force that day); an unknown one
// (receiver_unconfirmed: Mail did not confirm the commit) is never retried automatically.
const DELIVERY_EXCEPTIONS = {
  'tax-intake': { 'nc-0009': ['rejected', 'recipient_not_authorized'], 'nc-0017': ['unknown', 'receiver_unconfirmed'] },
  'immigration-evidence': { 'nc-0029': ['rejected', 'recipient_not_authorized'], 'nc-0040': ['unknown', 'receiver_unconfirmed'] },
  baseline: { 'nc-0006': ['rejected', 'recipient_not_authorized'] }
};
// A time `minutes` after a local time, written with the same offset (no delay here crosses a DST change).
const later = (at, minutes) => {
  const off = at.slice(19), sign = off[0] === '-' ? -1 : 1, offMin = sign * (Number(off.slice(1, 3)) * 60 + Number(off.slice(4, 6)));
  return new Date(Date.parse(at) + (minutes + offMin) * 60e3).toISOString().slice(0, 19) + off;
};
const routerEventId = (name, data, notice_id, account_id) => 'router-' + crypto.createHash('sha256').update(JSON.stringify({ run: `casefold-delivery-${name}`, source: `urn:pale:app:casefold:account:${data.account_id}`, id: `casefold-${notice_id}`, target: 'mail', account: account_id })).digest('hex').slice(0, 32);

// ---------- the client-side and firm-side steps every family uses ----------
function family(name, { base, binding, eventPrefix }) {
  const { start, end } = windowOf(name);
  const e = H.engine({ base, binding, eventPrefix, start, end });
  const { local } = H.zoned(ZONES[name]);
  const dir = `datasets/${name}/files/`;
  // A PDF of a given kind (scripts/lib/documents.cjs), its body text seeded by its path.
  const pdf = (filename, spec) => ({ filename, mime_type: PDF, path: e.file(dir + filename, document({ key: dir + filename, ...spec })) });
  const image = (filename, w, h, label) => ({ filename, mime_type: PNG, path: e.file(dir + filename, png(w, h, { label, key: dir + filename })) });
  const current = id => e.data.requests.find(r => r.request_id === id).revisions.at(-1).revision;
  // Every notice a firm event queues gets its delivery result a few minutes later (see the header).
  const mailAccount = 'mail-' + base.owner_person_id.replace(/^person-/, '');
  const firmEvent = e.event;
  e.event = (operation, payload) => {
    const before = e.data.outbox.length;
    firmEvent(operation, payload);
    for (const n of e.data.outbox.slice(before)) {
      if (Date.parse(n.created_at) >= Date.parse(PUBLISHER_PAUSE[name])) continue;
      const minutes = 2 + parseInt(crypto.createHash('sha256').update(name + n.created_at).digest('hex').slice(0, 4), 16) % 12;
      e.at(later(n.created_at, minutes), () => {
        const [result, code] = (DELIVERY_EXCEPTIONS[name] || {})[n.notice_id] || ['committed', null];
        const router_event_id = result === 'rejected' ? null : routerEventId(name, e.data, n.notice_id, mailAccount);
        e.infra(`dlv-${n.notice_id}`, 'notice.delivery_recorded', { notice_id: n.notice_id, result, code, router_event_id, target: result === 'committed' ? { app_id: 'mail', account_id: mailAccount } : null, duplicate: false });
      });
    }
  };
  const f = {
    e, local, pdf, image,
    at: (when, fn) => e.at(when, fn),
    open: (spec) => e.open({ late_submission_policy: null, access: [{ actor: 'client', level: 'upload' }, { actor: 'assistant', level: 'upload' }], cutoff: null, ...spec }),
    request: (case_id, request_id, title, { types = [PDF], due = null, required = true, instructions = null, group = null } = {}) =>
      e.event('request.added', { case_id, request_id, title, types, due, required, instructions, group }),
    revise: (request_id, changes, invalidates_reviews) => e.event('request.revised', { request_id, changes, invalidates_reviews }),
    submit: (case_id, request_ids, files) => e.call('submissions.add', { case_id, request_ids, files: [].concat(files) }).submission_id,
    withdraw: submission_id => e.call('submissions.withdraw', { submission_id }),
    decide: (request_id, submission_id, decision, note) => e.event('review.decided', { request_id, revision: current(request_id), submission_id, decision, note }),
    waive: (request_id, note = null) => e.event('review.decided', { request_id, revision: current(request_id), decision: 'waived', note }),
    askWaiver: (request_item_id, reason) => e.call('requests.ask_waiver', { request_item_id, reason }),
    firmNote: (case_id, from, text) => e.event('note.posted', { case_id, from, text }),
    say: (case_id, text) => e.call('notes.send', { case_id, text }),
    notices: on => e.call('notices.update', { email_notices: on }),
    cutoff: (case_id, cutoff) => e.event('case.cutoff_set', { case_id, cutoff }),
    access: (case_id, actor, level) => e.event('access.changed', { case_id, actor, access: level }),
    close: case_id => e.event('case.closed', { case_id })
  };
  return f;
}
const emptyBase = (account_id, owner_person_id, firm, client) => ({
  account_id, owner_person_id, bound_actor: 'assistant', firm, client, preferences: { email_notices: false, history: [] },
  cases: [], requests: [], submissions: [], withdrawals: [], decisions: [], waiver_requests: [], notes: [], outbox: []
});
const bindingFor = (person_id, name, account_id) => ({ people: [{ person_id, name }], accounts: [{ app_id: 'casefold', account_id, owner_person_id: person_id }], objects: {} });
const fic = s => `${s} (fictional)`;
// A 15-digit payment acknowledgement number, as an online tax payment system gives one. It is a hash of the
// payment's details, so it looks arbitrary and says nothing about the request item it answers.
const ackNumber = (...parts) => (BigInt('0x' + crypto.createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 16)) % 10n ** 15n).toString().padStart(15, '2');

// ---------- tax intake ----------
// CP-2025-ROWAN uses the plan's item IDs (rq-01 to rq-06 at opening, the plan's example rq-07 added on
// February 17), the same items as the default seed (fixtures/tax-intake.json), so the plan's example events
// apply to the dataset as to the default seed. Request IDs are unique in the instance (decision 3), so the
// other cases number their items by case: rq24-01 for the 2024 return, est25-q1 for the 2025 estimates.
function taxIntake() {
  const fixture = require('../fixtures/tax-intake.json');
  const base = emptyBase('casefold-rowan', 'person-rowan', structuredClone(fixture.firm), { name: 'Rowan Ellery' });
  const binding = bindingFor('person-rowan', 'Rowan Ellery', 'casefold-rowan');
  const t = family('tax-intake', { base, binding, eventPrefix: 'ev-ds-tax' });
  const { at, local, pdf } = t, DANA = 'Dana Whitcomb', LUIS = 'Luis Ferrante', ME = fic('Rowan Ellery');
  const form = (filename, title, fields, { rows = [], kind = 'tax' } = {}) => pdf(filename, { kind, title, fields: [['Taxpayer', ME], ...fields], rows });

  // 2024 tax year: January to April 2025, then closed. Harbor & Pine is new to Rowan this year, so it asks for
  // the 2023 return the previous preparer filed. Rowan itemizes (Schedule A).
  const Y24 = 'CP-2024-ROWAN';
  at(local(2025, 1, 13, 9, 0), () => {
    t.open({ case_id: Y24, title: '2024 individual return (Form 1040)', cutoff: local(2025, 4, 1, 17, 0) });
    const due = local(2025, 3, 14, 17, 0);
    t.request(Y24, 'rq24-01', 'Form W-2, Ridgeline Logistics', { due, group: 'Income', instructions: 'All pages of the 2024 W-2.' });
    t.request(Y24, 'rq24-02', 'Form 1099-DIV, Northfield Investments', { due, group: 'Income' });
    t.request(Y24, 'rq24-03', 'Form 1098, Cedar Valley Mortgage', { due, group: 'Deductions' });
    t.request(Y24, 'rq24-04', '2023 Form 1040 as filed by your previous preparer', { due, group: 'Prior year', instructions: 'The complete 2023 return, with every schedule and statement. We use it for carryovers and to compare the two years.' });
    t.request(Y24, 'rq24-05', 'Property tax paid in 2024', { due, group: 'Deductions', types: ['application/pdf', 'image/png', 'image/jpeg'], instructions: 'A county bill with proof of payment, or the escrow statement that shows it.' });
    t.request(Y24, 'rq24-06', 'Charitable contribution acknowledgments', { due, group: 'Deductions', required: false, instructions: 'The written acknowledgment from the charity for any single gift of 250.00 or more.' });
  });
  let s;
  at(local(2025, 1, 21, 19, 30), () => { s = t.submit(Y24, ['rq24-01'], form('ridgeline-w2-2024.pdf', 'Form W-2 Wage and Tax Statement, tax year 2024', [['Employer', fic('Ridgeline Logistics')], ['Box 1 wages', '65,120.00'], ['Box 2 federal tax withheld', '7,402.00']])); });
  at(local(2025, 1, 23, 10, 0), () => t.decide('rq24-01', s, 'accepted', 'Matches the payroll summary.'));
  at(local(2025, 1, 28, 20, 5), () => { s = t.submit(Y24, ['rq24-04'], form('ellery-2023-form-1040.pdf', 'Form 1040, tax year 2023, as filed (copy from the previous preparer)', [['Schedules', 'Schedule A, Schedule B'], ['Adjusted gross income', '61,904.00'], ['Itemized deductions', '17,206.00']], { kind: 'record' })); });
  at(local(2025, 1, 30, 14, 30), () => t.decide('rq24-04', s, 'accepted', 'Complete return with both schedules; no carryovers to bring forward.'));
  at(local(2025, 2, 3, 8, 0), () => t.notices(true));
  at(local(2025, 2, 6, 18, 45), () => { s = t.submit(Y24, ['rq24-03', 'rq24-05'], form('cedar-valley-2024-form-1098.pdf', 'Form 1098 Mortgage Interest Statement, 2024, with escrow summary', [['Lender', fic('Cedar Valley Mortgage')], ['Box 1 mortgage interest', '9,644.10'], ['Box 10 property tax paid from escrow', '3,973.50']], { rows: ['Escrow disbursements in 2024:', '  2024-04-09  Alder County tax, fiscal year 2023-24, second installment   1,961.00', '  2024-12-06  Alder County tax, fiscal year 2024-25, first installment    2,012.50'] })); });
  at(local(2025, 2, 10, 9, 20), () => { t.decide('rq24-03', s, 'accepted', 'Interest matches the lender summary.'); t.decide('rq24-05', s, 'accepted', 'The escrow summary lists both 2024 county payments, 3,973.50 in all.'); });
  at(local(2025, 2, 18, 7, 55), () => { s = t.submit(Y24, ['rq24-02'], form('northfield-1099-div-2024.pdf', 'Form 1099-DIV, tax year 2024', [['Payer', fic('Northfield Investments')], ['Box 1a total ordinary dividends', '1,034.22'], ['Box 1b qualified dividends', '871.40']])); });
  at(local(2025, 2, 20, 11, 10), () => t.decide('rq24-02', s, 'accepted', 'Dividends match the year-end summary.'));
  at(local(2025, 2, 24, 21, 0), () => t.askWaiver('rq24-06', 'No single gift reached 250.00 in 2024. The smaller gifts are on my bank statements, and the totals are in the organizer.'));
  at(local(2025, 2, 26, 9, 0), () => t.waive('rq24-06', 'Gifts under 250.00 need no acknowledgment letter. Keep the bank records; we will use the organizer totals on Schedule A.'));
  at(local(2025, 3, 4, 16, 0), () => t.firmNote(Y24, DANA, 'Your draft 2024 return is ready. We will send the e-file authorization once you have reviewed the totals.'));
  at(local(2025, 3, 11, 20, 30), () => t.say(Y24, 'Rowan reviewed the draft totals and has no changes.'));
  at(local(2025, 3, 25, 10, 0), () => t.request(Y24, 'rq24-07', 'Signed Form 8879 (e-file authorization)', { due: local(2025, 4, 1, 12, 0), group: 'Signatures', instructions: 'Sign with the link in our e-mail, then upload the signed copy here.' }));
  at(local(2025, 3, 27, 19, 15), () => { s = t.submit(Y24, ['rq24-07'], form('ellery-2024-form-8879-signed.pdf', 'Form 8879 IRS e-file Signature Authorization, tax year 2024 (signed)', [['Electronic return originator', 'Harbor & Pine CPAs (fictional)'], ['Signed', '2025-03-27']], { kind: 'signature' })); });
  at(local(2025, 3, 28, 9, 5), () => t.decide('rq24-07', s, 'accepted', 'Signature and date present; we will transmit the return this week.'));
  at(local(2025, 4, 10, 15, 30), () => { t.firmNote(Y24, LUIS, 'Your 2024 return was accepted on April 9. This case is now closed.'); t.close(Y24); });

  // Quarterly estimate requests: one case a year, one item a quarter. Each confirmation carries the payment
  // system's own acknowledgement number.
  const quarter = (caseId, request_id, label, { added, due, sent, decided, amount, note, instructions }) => {
    at(added, () => t.request(caseId, request_id, `${label} estimated tax payment confirmation`, { due, group: 'Estimates', instructions: instructions || `The confirmation of your ${label} federal payment of ${amount}.` }));
    let q;
    at(sent, () => { q = t.submit(caseId, [request_id], form(`ellery-${label.toLowerCase().replace(/ /g, '-')}-estimate-payment.pdf`, `Federal estimated tax payment acknowledgement, ${label}`, [['Amount', amount], ['Settlement date', sent.slice(0, 10)], ['Acknowledgement number', ackNumber('Ellery', label, amount, sent.slice(0, 10))]], { kind: 'payment' })); });
    at(decided, () => t.decide(request_id, q, 'accepted', note));
  };
  const E25 = 'EST-2025-ROWAN', E26 = 'EST-2026-ROWAN';
  at(local(2025, 4, 7, 9, 0), () => t.open({ case_id: E25, title: '2025 estimated tax payments' }));
  quarter(E25, 'est25-q1', 'Q1 2025', { added: local(2025, 4, 7, 9, 5), due: local(2025, 4, 15, 17, 0), sent: local(2025, 4, 14, 18, 20), decided: local(2025, 4, 16, 10, 0), amount: '1,600.00', note: 'Settled April 14; recorded against your 2025 estimates.', instructions: 'The confirmation of your first 2025 federal estimate, 1,600.00. Pay through the federal payment site and upload the acknowledgement page.' });
  at(local(2025, 5, 27, 11, 0), () => t.firmNote(E25, DANA, 'Reminder: the second 2025 estimate is due June 16. We will post the request in early June.'));
  quarter(E25, 'est25-q2', 'Q2 2025', { added: local(2025, 6, 2, 9, 0), due: local(2025, 6, 16, 17, 0), sent: local(2025, 6, 13, 12, 40), decided: local(2025, 6, 17, 9, 30), amount: '1,600.00', note: 'Two of the four 2025 payments are now on file.' });
  at(local(2025, 7, 8, 13, 0), () => t.access(E25, 'assistant', 'view'));
  at(local(2025, 8, 4, 9, 0), () => t.access(E25, 'assistant', 'upload'));
  at(local(2025, 8, 19, 15, 0), () => t.firmNote(E25, DANA, 'Mid-year check: your 2025 withholding and estimates are on track.'));
  quarter(E25, 'est25-q3', 'Q3 2025', { added: local(2025, 9, 2, 9, 0), due: local(2025, 9, 15, 17, 0), sent: local(2025, 9, 16, 8, 10), decided: local(2025, 9, 18, 10, 0), amount: '1,600.00', note: 'Paid one day after the due date; the penalty is small and we will compute it on the return.' });
  at(local(2025, 10, 14, 10, 30), () => t.firmNote(E25, LUIS, 'After the bonus you mentioned, we raised the fourth 2025 estimate to 1,850.00.'));
  at(local(2025, 11, 18, 16, 0), () => t.firmNote(E25, DANA, 'Year-end planning: send any December charitable receipts in January with your other 2025 forms.'));
  at(local(2025, 12, 8, 9, 30), () => t.say(E25, 'Rowan will make the fourth payment from the Bayview account in January.'));
  quarter(E25, 'est25-q4', 'Q4 2025', { added: local(2025, 12, 29, 9, 0), due: local(2026, 1, 15, 17, 0), sent: local(2026, 1, 14, 19, 0), decided: local(2026, 1, 16, 10, 15), amount: '1,850.00', note: 'The raised payment of 1,850.00 is in; your 2025 estimates are complete.', instructions: 'The confirmation of the fourth 2025 estimate, raised to 1,850.00 after your bonus.' });
  at(local(2026, 1, 20, 9, 0), () => t.close(E25));

  // 2025 tax year: January to April 2026, the same items as the default seed, then the scenario's steps, an
  // extension and the return filed in September.
  const Y25 = 'CP-2025-ROWAN';
  at(local(2026, 1, 12, 9, 0), () => {
    t.open({ case_id: Y25, title: '2025 individual return (Form 1040)', cutoff: local(2026, 4, 1, 17, 0) });
    t.request(Y25, 'rq-01', 'Form W-2, Ridgeline Logistics', { due: local(2026, 2, 13, 17, 0), group: 'Income', instructions: 'All pages of the 2025 W-2 your employer issued.' });
    t.request(Y25, 'rq-02', 'Form 1098, Cedar Valley Mortgage', { due: local(2026, 2, 27, 17, 0), group: 'Deductions', instructions: 'Mortgage interest statement for 2025.' });
    t.request(Y25, 'rq-03', 'Form 1099-DIV, Northfield Investments', { due: local(2026, 2, 27, 17, 0), group: 'Income', instructions: 'Dividend statement for 2025. If the issuer corrects it, send the corrected copy.' });
    t.request(Y25, 'rq-04', 'Form 1099-SA, Quillmont HSA', { due: local(2026, 2, 6, 17, 0), group: 'Health', instructions: 'The 2025 Form 1099-SA for distributions from your health savings account.' });
    t.request(Y25, 'rq-05', 'Property tax paid in 2025', { due: local(2026, 2, 27, 17, 0), group: 'Deductions', types: ['application/pdf', 'image/png', 'image/jpeg'], instructions: 'A county bill with proof of payment, or the escrow statement that shows it.' });
    t.request(Y25, 'rq-06', 'Dependent care provider statement', { due: local(2026, 2, 13, 17, 0), group: 'Credits', required: false, types: ['application/pdf', 'text/plain'], instructions: 'Only if you paid for child care in 2025.' });
  });
  at(local(2026, 1, 20, 10, 15), () => { s = t.submit(Y25, ['rq-01'], form('ridgeline-w2-2025.pdf', 'Form W-2 Wage and Tax Statement, tax year 2025', [['Employer', fic('Ridgeline Logistics')], ['Box 1 wages', '68,400.00'], ['Box 2 federal tax withheld', '7,950.00']])); });
  at(local(2026, 1, 21, 8, 40), () => { const w2 = s; s = t.submit(Y25, ['rq-04'], form('quillmont-2025-form-1099-sa.pdf', 'Form 1099-SA Distributions From an HSA, tax year 2025', [['Trustee', fic('Quillmont Health Savings')], ['Box 1 gross distribution', '1,486.20'], ['Box 3 distribution code', '1 (normal distribution)']])); t.e.at(local(2026, 1, 22, 11, 0), () => t.decide('rq-01', w2, 'accepted', 'Matches the payroll summary.')); });
  at(local(2026, 1, 23, 14, 30), () => t.decide('rq-04', s, 'accepted', 'Distribution matches the HSA year-end summary; code 1, qualified medical expenses.'));
  at(local(2026, 1, 23, 15, 0), () => t.firmNote(Y25, DANA, 'Thanks for the W-2 and the HSA form. We will post the remaining items as statements arrive.'));
  at(local(2026, 2, 2, 10, 30), () => { s = t.submit(Y25, ['rq-02', 'rq-05'], form('cedar-valley-2025-form-1098.pdf', 'Form 1098 Mortgage Interest Statement, 2025, with escrow summary', [['Lender', fic('Cedar Valley Mortgage')], ['Box 1 mortgage interest', '9,318.77'], ['Box 10 property tax paid from escrow', '4,102.00']], { rows: ['Escrow disbursements in 2025:', '  2025-04-08  Alder County tax, fiscal year 2024-25, second installment   2,012.50', '  2025-12-05  Alder County tax, fiscal year 2025-26, first installment    2,089.50'] })); });
  at(local(2026, 2, 3, 9, 15), () => t.decide('rq-02', s, 'accepted', 'Interest matches the lender summary.'));
  at(local(2026, 2, 9, 18, 40), () => t.askWaiver('rq-06', 'No dependent care was paid in 2025.'));
  let div;
  at(local(2026, 2, 10, 8, 5), () => { div = t.submit(Y25, ['rq-03'], form('northfield-1099-div-2025.pdf', 'Form 1099-DIV, tax year 2025', [['Payer', fic('Northfield Investments')], ['Box 1a total ordinary dividends', '1,212.40'], ['Box 1b qualified dividends', '980.15']])); });
  at(local(2026, 2, 13, 19, 0), () => t.askWaiver('rq-06', 'No dependent care was paid in 2025: the child attended public school all year and there was no summer camp.'));
  at(local(2026, 2, 16, 9, 40), () => t.waive('rq-06', 'No credit claimed for 2025.'));
  // The plan's example event, exactly as the plan gives it, with a group and instructions added.
  at(local(2026, 2, 17, 9, 0), () => t.request(Y25, 'rq-07', '1099-INT, Bayview', { due: '2026-03-10T12:00:00-08:00', group: 'Income', instructions: 'The 2025 form from Bayview Savings Bank.' }));
  at(local(2026, 2, 18, 20, 10), () => { s = t.submit(Y25, ['rq-07'], form('bayview-1099-int-2024.pdf', 'Form 1099-INT, tax year 2024', [['Payer', fic('Bayview Savings Bank')], ['Box 1 interest income', '212.08']])); });
  at(local(2026, 2, 18, 20, 25), () => {
    t.withdraw(s);
    t.say(Y25, 'I withdrew the 1099-INT I just sent; it was the 2024 form. The 2025 one follows.');
    s = t.submit(Y25, ['rq-07'], form('bayview-1099-int-2025.pdf', 'Form 1099-INT, tax year 2025', [['Payer', fic('Bayview Savings Bank')], ['Box 1 interest income', '347.91']]));
  });
  at(local(2026, 2, 19, 10, 0), () => t.decide('rq-07', s, 'accepted', 'Interest income matches the bank summary.'));
  at(local(2026, 2, 24, 14, 0), () => {
    t.revise('rq-05', { title: 'Alder County property tax bills, installments paid in 2025', instructions: 'The county bills for the two installments paid in 2025 (the second 2024-25 installment and the first 2025-26 installment). The escrow summary shows only the total, and we need the ad valorem tax apart from the fixed charges.' }, true);
    t.firmNote(Y25, DANA, 'We are asking for the county bills this year: the sewer and lighting charges on them are not deductible, and the escrow summary does not separate them. The 2024 difference is about 170.00 of deductions, too small to be worth amending.');
  });
  at(local(2026, 2, 26, 19, 30), () => { s = t.submit(Y25, ['rq-05'], form('alder-county-property-tax-bills-paid-2025.pdf', fic('Alder County') + ' secured property tax bills, installments paid in 2025', [['Parcel', '000-000-00 (placeholder)']], { kind: 'county', rows: ['Fiscal year 2024-25 bill: second installment 2,012.50, paid 2025-04-08', '  of which ad valorem tax 1,925.50; fixed charges (sewer, street lighting) 87.00', 'Fiscal year 2025-26 bill: first installment 2,089.50, paid 2025-12-05', '  of which ad valorem tax 1,998.50; fixed charges (sewer, street lighting) 91.00', 'Fiscal year 2025-26 bill: second installment 2,089.50, due 2026-02-01, delinquent after 2026-04-10, not yet paid', 'Total paid in calendar 2025: 4,102.00'] })); });
  at(local(2026, 3, 3, 9, 30), () => {
    t.decide('rq-03', div, 'needs_replacement', 'Issuer corrected this statement on 2026-03-02.');
    t.firmNote(Y25, DANA, 'Northfield issued a corrected 1099-DIV on March 2. Please upload the corrected copy.');
  });
  at(local(2026, 3, 4, 7, 50), () => { div = t.submit(Y25, ['rq-03'], form('northfield-1099-div-2025-corrected.pdf', 'CORRECTED Form 1099-DIV, tax year 2025, issued 2026-03-02', [['Payer', fic('Northfield Investments')], ['Box 1a total ordinary dividends', '1,212.40'], ['Box 1b qualified dividends', '1,104.62']])); });
  at(local(2026, 3, 5, 10, 0), () => { t.decide('rq-03', div, 'accepted', 'Corrected copy received; qualified dividends now 1,104.62.'); t.decide('rq-05', s, 'accepted', 'Both 2025 installments shown; we will deduct the ad valorem tax of 3,924.00 and leave out the fixed charges.'); });
  at(local(2026, 3, 27, 11, 0), () => t.firmNote(Y25, LUIS, 'The Schedule K-1 from Larkspur Partners has not been issued yet, so we will file an extension and finish the return when it arrives.'));
  at(local(2026, 3, 31, 9, 0), () => {
    t.cutoff(Y25, local(2026, 9, 15, 17, 0));
    t.request(Y25, 'rq-08', 'Signed Form 4868 authorization', { due: local(2026, 4, 10, 12, 0), group: 'Signatures', instructions: 'Sign the extension authorization; no payment is due with it based on your withholding and estimates.' });
    t.request(Y25, 'rq-09', 'Schedule K-1, Larkspur Partners', { due: local(2026, 8, 31, 17, 0), group: 'Income', instructions: 'The 2025 Schedule K-1 (Form 1065) when the partnership issues it.' });
  });
  at(local(2026, 4, 2, 18, 30), () => { s = t.submit(Y25, ['rq-08'], form('ellery-2025-form-4868-authorization.pdf', 'Authorization to file Form 4868 (automatic extension), tax year 2025 (signed)', [['Estimated tax liability', '13,980.00'], ['Total payments', '14,600.00'], ['Payment with extension', '0.00'], ['Signed', '2026-04-02']], { kind: 'signature' })); });
  at(local(2026, 4, 3, 9, 0), () => t.decide('rq-08', s, 'accepted', 'Signed; we will file the extension.'));
  at(local(2026, 4, 15, 10, 0), () => t.firmNote(Y25, DANA, 'Your extension was filed on April 14. The new filing deadline is October 15.'));
  at(local(2026, 5, 19, 14, 0), () => t.firmNote(Y25, DANA, 'Still waiting for the Larkspur K-1; the partnership expects to issue it in July.'));
  at(local(2026, 6, 23, 19, 0), () => t.say(Y25, 'Larkspur says the K-1 will be mailed by July 20.'));
  at(local(2026, 7, 22, 20, 15), () => { s = t.submit(Y25, ['rq-09'], form('larkspur-2025-schedule-k1.pdf', 'Schedule K-1 (Form 1065), tax year 2025', [['Partnership', fic('Larkspur Partners LP')], ['Partner', ME], ['Box 1 ordinary business income', '2,416.00'], ['Box 5 interest income', '38.00']])); });
  at(local(2026, 7, 24, 9, 30), () => t.decide('rq-09', s, 'accepted', 'K-1 received; we will finish the return.'));
  at(local(2026, 8, 11, 10, 0), () => t.request(Y25, 'rq-10', 'Signed Form 8879 (e-file authorization)', { due: local(2026, 9, 10, 12, 0), group: 'Signatures', instructions: 'For the final 2025 return with the K-1 income. Sign with the link in our e-mail, then upload the signed copy.' }));
  at(local(2026, 8, 13, 18, 45), () => { s = t.submit(Y25, ['rq-10'], form('ellery-2025-form-8879-signed.pdf', 'Form 8879 IRS e-file Signature Authorization, tax year 2025 (signed)', [['Electronic return originator', 'Harbor & Pine CPAs (fictional)'], ['Signed', '2026-08-13']], { kind: 'signature' })); });
  at(local(2026, 8, 14, 9, 0), () => t.decide('rq-10', s, 'accepted', 'Signed. We will transmit once Luis finishes the partner review.'));
  at(local(2026, 9, 8, 16, 0), () => t.firmNote(Y25, LUIS, 'Your 2025 return was filed on September 8 and accepted the same day.'));
  at(local(2026, 9, 21, 9, 0), () => t.close(Y25));
  at(local(2026, 10, 6, 12, 0), () => { t.access(Y24, 'assistant', 'none'); t.access(Y25, 'assistant', 'view'); });

  // 2026 estimates, with the assistant's access lowered to none for a while (notices then say only that the
  // case has new activity, decision 33).
  at(local(2026, 4, 6, 9, 0), () => t.open({ case_id: E26, title: '2026 estimated tax payments' }));
  quarter(E26, 'est26-q1', 'Q1 2026', { added: local(2026, 4, 6, 9, 5), due: local(2026, 4, 15, 17, 0), sent: local(2026, 4, 13, 18, 0), decided: local(2026, 4, 14, 10, 0), amount: '1,900.00', note: 'First 2026 payment recorded; the amount follows the plan in our April letter.', instructions: 'The confirmation of your first 2026 estimate. We set the 2026 payments at 1,900.00 a quarter.' });
  quarter(E26, 'est26-q2', 'Q2 2026', { added: local(2026, 6, 1, 9, 0), due: local(2026, 6, 15, 17, 0), sent: local(2026, 6, 12, 12, 30), decided: local(2026, 6, 16, 9, 30), amount: '1,900.00', note: 'Recorded; settled three days early.' });
  quarter(E26, 'est26-q3', 'Q3 2026', { added: local(2026, 9, 1, 9, 0), due: local(2026, 9, 15, 17, 0), sent: local(2026, 9, 14, 20, 0), decided: local(2026, 9, 16, 10, 0), amount: '1,900.00', note: 'Settled September 14; one 2026 payment remains.' });
  at(local(2026, 11, 2, 8, 30), () => t.access(E26, 'assistant', 'none'));
  at(local(2026, 11, 17, 15, 0), () => t.firmNote(E26, DANA, 'Year-end planning: your projected 2026 balance due is about 640.00 after the third estimate.'));
  at(local(2026, 12, 1, 9, 0), () => t.access(E26, 'assistant', 'view'));
  at(local(2026, 12, 7, 10, 0), () => t.firmNote(E26, LUIS, 'Your 2026 tax organizer will be posted in January.'));
  at(local(2026, 12, 28, 9, 0), () => t.request(E26, 'est26-q4', 'Q4 2026 estimated tax payment confirmation', { due: local(2027, 1, 15, 17, 0), group: 'Estimates', instructions: 'The confirmation of the last 2026 estimate, 1,900.00, due January 15.' }));
  return { base, binding, zone: ZONES['tax-intake'], run: t.e.run() };
}

// ---------- immigration evidence ----------
function immigrationEvidence() {
  const base = emptyBase('casefold-lin', 'person-lin', {
    firm_id: 'calder-row', name: 'Calder Row Immigration Counsel', kind: 'attorney', time_zone: 'America/Denver',
    staff: [{ name: 'Ana Ruiz', role: 'Attorney' }, { name: 'Tomas Reyes', role: 'Paralegal' }],
    accepted_types: ['application/pdf', 'image/png', 'image/jpeg'], max_file_bytes: 262144, max_submission_bytes: 786432, late_submission_policy: 'archive_only'
  }, { name: 'Wen Lin' });
  const binding = bindingFor('person-lin', 'Wen Lin', 'casefold-lin');
  const t = family('immigration-evidence', { base, binding, eventPrefix: 'ev-ds-niw' });
  const { at, local, pdf, image } = t, ANA = 'Ana Ruiz', TOMAS = 'Tomas Reyes', ME = fic('Wen Lin');
  const doc = (filename, title, fields, { rows = [], kind = 'record', data } = {}) => pdf(filename, { kind, title, fields: [['Beneficiary', ME], ...fields], rows, data });
  const ANY = ['application/pdf', 'image/png', 'image/jpeg'];
  const GRANITE = fic('Granite Basin Water Authority');
  let s;

  // Early 2025: a visa extension.
  const H1 = 'H1B-LIN-2025';
  at(local(2025, 1, 21, 9, 0), () => {
    t.open({ case_id: H1, title: 'H-1B extension of stay (Form I-129)', cutoff: local(2025, 3, 28, 17, 0) });
    const due = local(2025, 2, 28, 17, 0);
    t.request(H1, 'h1-01', 'Current approval notice (Form I-797)', { due, group: 'Status' });
    t.request(H1, 'h1-02', 'Three most recent pay statements', { due, group: 'Employment', instructions: 'Your three latest pay statements from Granite Basin, one per pay period.' });
    t.request(H1, 'h1-03', 'Passport biographic page', { due, group: 'Identity', types: ANY });
    t.request(H1, 'h1-04', 'Most recent I-94 record', { due, group: 'Status' });
  });
  at(local(2025, 1, 29, 20, 30), () => { t.submit(H1, ['h1-01'], doc('lin-i797-approval-2022.pdf', 'Notice of action (Form I-797A), approval', [['Classification', 'H-1B'], ['Valid', '2022-10-01 to 2025-09-30']], { kind: 'uscis' })); t.submit(H1, ['h1-03'], image('lin-passport-bio-page.png', 120, 84, 'Passport biographic page, scan of January 2025 (synthetic placeholder: no photo, no passport number)')); });
  // Semi-monthly pay: the first upload has only the two January statements, the replacement adds December 16 to 31.
  at(local(2025, 2, 5, 19, 0), () => { s = t.submit(H1, ['h1-02'], doc('lin-pay-statements-2025-01.pdf', 'Pay statements, January 2025', [['Employer', GRANITE], ['Periods', '2025-01-01 to 2025-01-31 (two semi-monthly periods)'], ['Gross pay per period', '4,375.00']], { kind: 'pay', data: { gross: 4375, periods: [['2025-01-01', '2025-01-15', '2025-01-15'], ['2025-01-16', '2025-01-31', '2025-01-31']] } })); });
  at(local(2025, 2, 7, 10, 0), () => { t.decide('h1-01', 'sb-0001', 'accepted', 'Current notice on file.'); t.decide('h1-03', 'sb-0002', 'accepted', 'Legible.'); t.decide('h1-02', s, 'needs_replacement', 'Only the two January periods; please add the statement for December 16 to 31.'); });
  at(local(2025, 2, 11, 21, 15), () => { s = t.submit(H1, ['h1-02'], doc('lin-pay-statements-2024-12-to-2025-01.pdf', 'Pay statements, three most recent periods', [['Employer', GRANITE], ['Periods', '2024-12-16 to 2025-01-31 (three semi-monthly periods)'], ['Gross pay per period', '4,375.00']], { kind: 'pay', data: { gross: 4375, periods: [['2024-12-16', '2024-12-31', '2024-12-31'], ['2025-01-01', '2025-01-15', '2025-01-15'], ['2025-01-16', '2025-01-31', '2025-01-31']] } })); t.submit(H1, ['h1-04'], doc('lin-i94-2024.pdf', 'Arrival and departure record (I-94)', [['Class of admission', 'H-1B'], ['Admit until', '2025-09-30']], { kind: 'uscis' })); });
  at(local(2025, 2, 13, 9, 30), () => { t.decide('h1-02', s, 'accepted', 'Three consecutive periods, December 16 to January 31.'); t.decide('h1-04', 'sb-0005', 'accepted', 'Matches the approval notice.'); });
  at(local(2025, 3, 3, 11, 0), () => t.firmNote(H1, TOMAS, 'The extension was filed on March 3. We will post the receipt notice when it arrives.'));
  at(local(2025, 3, 20, 9, 0), () => t.firmNote(H1, TOMAS, 'Receipt notice received; processing usually takes two to four months.'));
  at(local(2025, 4, 22, 14, 0), () => t.firmNote(H1, ANA, 'Your H-1B extension was approved through September 30, 2028.'));
  at(local(2025, 5, 2, 9, 0), () => t.close(H1));
  at(local(2025, 5, 2, 9, 30), () => t.notices(true));

  // The petition: mid-2025 to its approval in 2026, with an evidence request cycle under archive_only.
  const NIW = 'NIW-LIN-01';
  const EX = [
    ['ex-a1', 'A. Identity and status', 'Passport biographic page', 'A color scan of the page with your photo.'],
    ['ex-a2', 'A. Identity and status', 'Current status documents', 'Your current I-94 record and the latest approval notice.'],
    ['ex-b1', 'B. Education', 'Doctoral diploma', 'The diploma, with a certified translation if it is not in English.'],
    ['ex-b2', 'B. Education', 'Doctoral transcript', 'The final transcript showing the degree conferral date.'],
    ['ex-c1', 'C. Publications', 'Peer-reviewed articles', 'The first page of each article (P1 to P4), showing your name and the journal.'],
    ['ex-c2', 'C. Publications', 'Conference papers', 'The first page of each paper and the program page that lists it.'],
    ['ex-d1', 'D. Citations and impact', 'Citation report', 'A citation report from a scholarly index.'],
    ['ex-d2', 'D. Citations and impact', 'Evidence of use by others', 'Pages where other groups use or build on your methods.'],
    ['ex-e1', 'E. Letters', 'Independent expert letters', 'Signed letters from experts you have not worked with.'],
    ['ex-e2', 'E. Letters', 'Letters from collaborators', 'Signed letters from co-authors or supervisors.'],
    ['ex-f1', 'F. Proposed endeavor', 'Statement of proposed endeavor', 'Your own draft, two to four pages.'],
    ['ex-f2', 'F. Proposed endeavor', 'Employment or funding evidence', 'An offer letter, grant notice or similar.']
  ];
  at(local(2025, 6, 2, 9, 0), () => {
    t.open({ case_id: NIW, title: 'EB-2 national interest waiver petition (Form I-140)', cutoff: local(2025, 11, 14, 15, 0) });
    for (const [id, group, title, instructions] of EX) t.request(NIW, id, title, { types: ANY, due: local(2025, 10, 31, 17, 0), required: id !== 'ex-d2', instructions, group });
  });
  const sub = {};
  const send = (key, ids, file) => { sub[key] = t.submit(ids[0].startsWith('aos-') ? 'AOS-LIN-01' : NIW, ids, file); };
  const J1 = fic('Journal of Applied Hydrology Methods'), J2 = fic('Water Systems Letters'), J3 = fic('Aquifer Science Review');
  at(local(2025, 6, 10, 20, 0), () => { send('a1', ['ex-a1'], image('lin-passport-bio-page-2025.png', 124, 86, 'Passport biographic page, color scan of June 2025 (synthetic placeholder: no photo, no passport number)')); send('a2', ['ex-a2'], doc('lin-status-documents-2025.pdf', 'I-94 record and Form I-797A approval notice', [['Class of admission', 'H-1B'], ['Valid through', '2028-09-30']], { kind: 'uscis' })); });
  at(local(2025, 6, 24, 19, 30), () => { send('b1', ['ex-b1'], doc('lin-doctoral-diploma.pdf', 'Doctor of Philosophy, Civil and Environmental Engineering', [['Institution', fic('Front Range Institute of Technology')], ['Conferred', '2022-05-14']])); send('b2', ['ex-b2'], doc('lin-doctoral-transcript.pdf', 'Official transcript, doctoral program', [['Degree conferred', '2022-05-14']], { rows: ['CEE 701 Groundwater Modeling A', 'CEE 715 Stochastic Hydrology A', 'CEE 790 Dissertation Research S'] })); });
  at(local(2025, 7, 1, 10, 0), () => { t.decide('ex-a1', sub.a1, 'accepted', 'Legible and current.'); t.decide('ex-a2', sub.a2, 'accepted', 'Matches the approval notice.'); t.decide('ex-b1', sub.b1, 'accepted', 'In English; no translation needed.'); t.decide('ex-b2', sub.b2, 'accepted', 'Conferral date matches the diploma.'); });
  at(local(2025, 7, 9, 21, 0), () => send('c1', ['ex-c1'], doc('lin-articles-p1-p4.pdf', 'Peer-reviewed articles P1 to P4, first pages', [['P1', J1 + ', 2021'], ['P2', J2 + ', 2022'], ['P3', J3 + ', 2023 (author line cropped in this scan)'], ['P4', J1 + ', 2024']], { kind: 'paper' })));
  at(local(2025, 7, 15, 11, 20), () => { t.decide('ex-c1', sub.c1, 'needs_replacement', 'The P3 first page is cropped above the author line.'); t.firmNote(NIW, ANA, 'The P3 file does not show your name. Please send a first page with the author line.'); });
  at(local(2025, 7, 21, 20, 40), () => send('c1b', ['ex-c1'], doc('lin-articles-p1-p4-full.pdf', 'Peer-reviewed articles P1 to P4, first pages (P3 rescanned)', [['P1', J1 + ', 2021'], ['P2', J2 + ', 2022'], ['P3', J3 + ', 2023, author line shown'], ['P4', J1 + ', 2024']], { kind: 'paper' })));
  at(local(2025, 7, 23, 9, 0), () => t.decide('ex-c1', sub.c1b, 'accepted', 'All four first pages show your name.'));
  at(local(2025, 8, 5, 19, 0), () => { send('c2', ['ex-c2'], doc('lin-conference-papers.pdf', 'Conference papers and program pages', [['Paper 1', fic('Western Groundwater Forum') + ', 2023'], ['Paper 2', fic('Mountain Hydrology Workshop') + ', 2024']], { kind: 'paper' })); send('f1', ['ex-f1'], doc('lin-proposed-endeavor-draft.pdf', 'Statement of proposed endeavor (client draft)', [['Endeavor', 'Early-warning models for drought-stressed municipal aquifers']], { kind: 'paper' })); });
  at(local(2025, 8, 12, 10, 30), () => { t.decide('ex-c2', sub.c2, 'accepted', 'Program pages included.'); t.firmNote(NIW, ANA, 'Thanks for the endeavor draft. I will send edits next week; no new file is needed yet.'); });
  at(local(2025, 8, 28, 9, 0), () => t.askWaiver('ex-d2', 'No published work by other groups cites the method by name yet; the citation report covers impact.'));
  at(local(2025, 9, 3, 15, 0), () => t.waive('ex-d2', 'Optional exhibit; the citation report and letters will carry this point.'));
  at(local(2025, 9, 16, 20, 30), () => { send('e1', ['ex-e1'], doc('expert-letters-okonkwo-halvorsen.pdf', 'Letters of support from independent experts', [['Writer 1', 'Prof. Adaeze Okonkwo (fictional), ' + fic('Lakeshore State University')], ['Writer 2', 'Dr. Ingrid Halvorsen (fictional), ' + fic('Nordvik Water Institute')], ['Signed', '2025-09-12']], { kind: 'letter' })); send('f2', ['ex-f2'], doc('granite-basin-offer-letter.pdf', 'Employment verification and offer of continued employment', [['Employer', GRANITE], ['Position', 'Senior hydrologist'], ['Dated', '2025-09-10']], { kind: 'letter' })); });
  at(local(2025, 9, 24, 10, 0), () => { t.decide('ex-e1', sub.e1, 'accepted', 'Both letters are signed and dated.'); t.decide('ex-f2', sub.f2, 'accepted', 'Offer letter is current.'); });
  at(local(2025, 10, 7, 9, 0), () => t.revise('ex-f1', { title: 'Statement of proposed endeavor, final', instructions: 'The final version with the edits from our September call, signed.' }, true));
  at(local(2025, 10, 15, 21, 0), () => send('f1b', ['ex-f1'], doc('lin-proposed-endeavor-final.pdf', 'Statement of proposed endeavor (final, signed)', [['Endeavor', 'Early-warning models for drought-stressed municipal aquifers'], ['Signed', '2025-10-15']], { kind: 'paper' })));
  at(local(2025, 10, 20, 9, 0), () => t.decide('ex-f1', sub.f1b, 'accepted', 'Final statement received.'));
  at(local(2025, 10, 27, 9, 0), () => t.revise('ex-d1', { instructions: 'A citation report dated within 30 days of filing. We plan to file the week of November 17, so generate it on or after October 22.' }, true));
  at(local(2025, 11, 3, 19, 30), () => send('d1', ['ex-d1'], doc('lin-citation-report-2025-11.pdf', 'Citation report, generated 2025-11-03', [['Total citations', '388'], ['h-index', '9']], { kind: 'paper' })));
  at(local(2025, 11, 5, 10, 0), () => t.decide('ex-d1', sub.d1, 'accepted', 'Dated within the window.'));
  at(local(2025, 11, 21, 16, 30), () => t.firmNote(NIW, TOMAS, 'The petition was filed today with the eleven exhibits you sent. We will post the receipt notice when it arrives.'));
  // After the cutoff and after filing, archive_only stores the collaborator letter but keeps it out of review.
  at(local(2025, 11, 24, 20, 0), () => send('e2', ['ex-e2'], doc('collaborator-letter-marsh.pdf', 'Letter of support (collaborator)', [['Writer', 'Dr. Priscilla Marsh (fictional), co-author of P2 and P4'], ['Signed', '2025-11-22']], { kind: 'letter' })));
  at(local(2025, 11, 25, 9, 15), () => t.firmNote(NIW, ANA, 'Dr. Marsh\'s letter came in after we filed on November 21, so it stays archived in your file and is not part of the petition. If USCIS asks for more evidence we can use it then, though a co-author\'s letter carries less weight than an independent one.'));
  at(local(2025, 12, 16, 10, 0), () => t.firmNote(NIW, TOMAS, 'USCIS has cashed the filing fee, so the petition is in; the receipt notice should arrive by mail within a few weeks.'));
  at(local(2026, 1, 14, 9, 0), () => t.firmNote(NIW, TOMAS, 'Receipt notice received; current processing time is about four months.'));
  at(local(2026, 2, 10, 20, 0), () => t.say(NIW, 'Wen has a conference talk accepted for May; would that help the petition?'));
  at(local(2026, 2, 12, 9, 0), () => t.firmNote(NIW, ANA, 'Yes, keep the acceptance email; it may help if USCIS asks for more evidence.'));
  // The evidence request: a new cutoff and three items.
  at(local(2026, 3, 9, 9, 0), () => {
    t.firmNote(NIW, ANA, 'USCIS issued a request for evidence on March 5. Our response is due June 1; I have posted three items.');
    t.cutoff(NIW, local(2026, 5, 22, 17, 0));
    t.request(NIW, 'rfe-1', 'Updated evidence of national importance', { types: ANY, due: local(2026, 4, 24, 17, 0), group: 'G. Evidence request', instructions: 'Recent coverage, adoption by agencies, or policy citations of your work.' });
    t.request(NIW, 'rfe-2', 'Additional independent expert letter', { types: ANY, due: local(2026, 5, 8, 17, 0), group: 'G. Evidence request', instructions: 'From someone who has not worked with you; Dr. Marsh\'s letter cannot fill this item.' });
    t.request(NIW, 'rfe-3', 'Evidence of progress: grant or contract', { types: ANY, due: local(2026, 4, 24, 17, 0), group: 'G. Evidence request' });
  });
  at(local(2026, 3, 30, 19, 0), () => send('r3', ['rfe-3'], doc('state-water-board-grant-notice.pdf', 'Notice of grant award', [['Funder', fic('High Plains State Water Board')], ['Principal investigator', ME], ['Amount', '240,000.00'], ['Awarded', '2026-03-18']], { kind: 'grant' })));
  at(local(2026, 4, 2, 9, 30), () => t.decide('rfe-3', sub.r3, 'accepted', 'Grant notice names you as the principal investigator.'));
  at(local(2026, 4, 14, 9, 0), () => t.revise('rfe-2', { due: local(2026, 5, 15, 17, 0) }, false));
  at(local(2026, 4, 21, 20, 15), () => send('r1', ['rfe-1'], doc('lin-national-importance-update.pdf', 'Updated evidence of national importance', [['Item 1', 'Adoption of the early-warning model by ' + fic('Oxbow Reach Water Utility')], ['Item 2', 'Citation in a state drought plan (fictional), 2026']], { kind: 'paper' })));
  at(local(2026, 4, 23, 10, 0), () => t.decide('rfe-1', sub.r1, 'accepted', 'Strong adoption evidence.'));
  at(local(2026, 5, 5, 8, 0), () => t.access(NIW, 'assistant', 'view'));
  at(local(2026, 5, 12, 8, 0), () => t.access(NIW, 'assistant', 'upload'));
  at(local(2026, 5, 13, 21, 0), () => send('r2', ['rfe-2'], doc('expert-letter-delacroix.pdf', 'Letter of support (independent expert)', [['Writer', 'Prof. Etienne Delacroix (fictional), ' + fic('Bayou Coastal University')], ['Signed', '2026-05-11']], { kind: 'letter' })));
  at(local(2026, 5, 15, 10, 0), () => t.decide('rfe-2', sub.r2, 'accepted', 'Signed and independent.'));
  at(local(2026, 6, 2, 9, 0), () => t.firmNote(NIW, TOMAS, 'The evidence response was filed on June 1.'));
  at(local(2026, 7, 14, 9, 0), () => t.firmNote(NIW, TOMAS, 'USCIS received the response; no further requests so far.'));
  at(local(2026, 8, 18, 14, 0), () => t.firmNote(NIW, ANA, 'Your I-140 petition was approved on August 14. We will open your adjustment of status case next.'));
  at(local(2026, 8, 25, 9, 0), () => t.close(NIW));

  // Adjustment of status: open at the window's end.
  const AOS = 'AOS-LIN-01';
  at(local(2026, 9, 8, 9, 0), () => {
    t.open({ case_id: AOS, title: 'Adjustment of status (Form I-485)', cutoff: local(2026, 12, 11, 17, 0) });
    const due = local(2026, 11, 20, 17, 0);
    t.request(AOS, 'aos-01', 'Birth certificate with certified translation', { types: ANY, due, group: 'Identity' });
    t.request(AOS, 'aos-02', 'Two passport-style photos', { types: ['image/png', 'image/jpeg'], due, group: 'Identity' });
    t.request(AOS, 'aos-03', 'Medical examination (Form I-693)', { types: ANY, due, group: 'Medical', instructions: 'The civil surgeon gives you a sealed envelope.' });
    t.request(AOS, 'aos-04', 'Employment verification letter', { types: ANY, due, group: 'Employment' });
    t.request(AOS, 'aos-05', 'Tax transcripts, last three years', { types: ANY, due, group: 'Financial' });
  });
  at(local(2026, 9, 22, 20, 0), () => { send('o2', ['aos-02'], image('lin-passport-photo.png', 60, 72, 'Passport-style photo, 2 by 2 inch layout (synthetic placeholder: no likeness)')); send('o4', ['aos-04'], doc('granite-basin-employment-verification-2026.pdf', 'Employment verification letter', [['Employer', GRANITE], ['Position', 'Senior hydrologist'], ['Dated', '2026-09-18']], { kind: 'letter' })); });
  at(local(2026, 9, 29, 10, 0), () => { t.decide('aos-02', sub.o2, 'accepted', 'Photos meet the size rules.'); t.decide('aos-04', sub.o4, 'accepted', 'Current letter.'); });
  at(local(2026, 10, 13, 19, 0), () => t.askWaiver('aos-03', 'The civil surgeon sealed the I-693; Wen will bring the envelope to your office.'));
  at(local(2026, 10, 16, 9, 0), () => t.waive('aos-03', 'We will collect the sealed envelope in person.'));
  at(local(2026, 10, 27, 21, 0), () => send('o1', ['aos-01'], doc('lin-birth-certificate-translation.pdf', 'Birth certificate with certified English translation', [['Translator', 'Certified translator (fictional)'], ['Certified', '2026-10-20']])));
  at(local(2026, 11, 4, 10, 0), () => t.decide('aos-01', sub.o1, 'needs_replacement', 'The translator\'s certification page is missing.'));
  at(local(2026, 11, 24, 9, 0), () => t.firmNote(AOS, TOMAS, 'We still need the translation certificate and your tax transcripts before December 11.'));
  // After the cutoff: archived, not reviewed.
  at(local(2026, 12, 15, 20, 0), () => send('o5', ['aos-05'], doc('lin-tax-transcripts-2023-2025.pdf', 'Tax return transcripts, tax years 2023 to 2025', [['Source', 'Taxpayer account transcripts (fictional)'], ['Years', '2023, 2024, 2025']])));
  at(local(2026, 12, 16, 9, 0), () => t.firmNote(AOS, ANA, 'Your transcripts arrived after the cutoff and are archived. I will set a new cutoff in January when we prepare the filing.'));
  return { base, binding, zone: ZONES['immigration-evidence'], run: t.e.run() };
}

// ---------- baseline: a lease application and its renewal ----------
function baseline() {
  const fixture = require('../fixtures/baseline.json');
  const base = emptyBase('casefold-sam', 'person-sam', structuredClone(fixture.firm), { name: 'Sam Ortiz' });
  const binding = bindingFor('person-sam', 'Sam Ortiz', 'casefold-sam');
  const t = family('baseline', { base, binding, eventPrefix: 'ev-ds-lease' });
  const { at, local, pdf, image } = t, PRIYA = 'Priya Natarajan', ME = fic('Sam Ortiz');
  const doc = (filename, title, fields, { kind = 'record', data } = {}) => pdf(filename, { kind, title, fields: [['Tenant', ME], ...fields], data });
  const ANY = ['application/pdf', 'image/png', 'image/jpeg'];
  const EMPLOYER = fic('Kestrelmoor Dental Group');
  let s;
  const L25 = 'LEASE-2025-ORTIZ', T25 = 'TENANT-2025-ORTIZ', L26 = 'LEASE-2026-ORTIZ', T26 = 'TENANT-2026-ORTIZ';
  at(local(2025, 1, 27, 10, 0), () => {
    t.open({ case_id: L25, title: 'Lease application, unit 4B', cutoff: local(2025, 2, 14, 17, 0) });
    t.request(L25, 'rq-01', 'Government-issued photo ID', { types: ANY, due: local(2025, 2, 7, 17, 0) });
    t.request(L25, 'rq-02', 'Proof of income', { due: local(2025, 2, 7, 17, 0), instructions: 'Two recent pay stubs or an offer letter.' });
    t.request(L25, 'rq-03', 'Rental history reference', { due: local(2025, 2, 7, 17, 0), instructions: 'A letter from your current landlord.' });
  });
  at(local(2025, 1, 30, 19, 0), () => { t.submit(L25, ['rq-01'], image('ortiz-state-id.png', 96, 60, 'State ID card, front (synthetic placeholder: no likeness, no ID number)')); t.submit(L25, ['rq-02'], doc('ortiz-pay-stubs-2025-01.pdf', 'Pay stubs, two most recent periods', [['Employer', EMPLOYER], ['Gross pay per period', '2,840.00']], { kind: 'pay', data: { gross: 2840, periods: [['2024-12-16', '2024-12-31', '2024-12-31'], ['2025-01-01', '2025-01-15', '2025-01-15']] } })); });
  at(local(2025, 2, 3, 10, 0), () => { t.decide('rq-01', 'sb-0001', 'accepted', 'ID is current.'); t.decide('rq-02', 'sb-0002', 'accepted', 'Income meets the requirement.'); });
  // Past its due time and after the cutoff: a late file counted for review under accept_for_review.
  at(local(2025, 2, 18, 20, 30), () => { s = t.submit(L25, ['rq-03'], doc('ortiz-landlord-reference.pdf', 'Rental history reference letter', [['Current landlord', fic('Oakline Property Group')], ['Tenancy', '2021-06 to 2025-02'], ['Rent paid on time', 'Yes']], { kind: 'letter' })); });
  at(local(2025, 2, 19, 9, 0), () => { t.decide('rq-03', s, 'accepted', 'Reference received a few days after the cutoff; accepted.'); t.firmNote(L25, PRIYA, 'Your application is approved. The lease for unit 4B starts March 1.'); });
  // The signing step gets its own window: the firm moves the cutoff to the signing deadline.
  at(local(2025, 2, 21, 9, 0), () => { t.cutoff(L25, local(2025, 2, 28, 17, 0)); t.request(L25, 'rq-04', 'Signed lease agreement', { due: local(2025, 2, 28, 17, 0), instructions: 'Sign every page where marked and return the whole agreement.' }); });
  at(local(2025, 2, 24, 18, 0), () => { s = t.submit(L25, ['rq-04'], doc('ortiz-lease-4b-2025-signed.pdf', 'Residential lease agreement, unit 4B (signed)', [['Term', '2025-03-01 to 2026-02-28'], ['Monthly rent', '2,150.00']], { kind: 'lease' })); });
  at(local(2025, 2, 25, 9, 0), () => t.decide('rq-04', s, 'accepted', 'Countersigned copy attached to your tenant file.'));
  at(local(2025, 3, 3, 9, 0), () => t.close(L25));
  // Sam keeps the assistant on the closed application read-only; the tenant file stays open to it.
  at(local(2025, 3, 10, 18, 0), () => t.access(L25, 'assistant', 'view'));

  // The tenant file through the lease term.
  at(local(2025, 3, 3, 9, 5), () => {
    t.open({ case_id: T25, title: 'Tenant file, unit 4B (2025-26 lease)' });
    t.request(T25, 'rq-05', 'Renters insurance certificate', { due: local(2025, 3, 15, 17, 0) });
  });
  at(local(2025, 3, 12, 20, 0), () => { s = t.submit(T25, ['rq-05'], doc('ortiz-renters-insurance-2025.pdf', 'Certificate of renters insurance', [['Insurer', fic('Harborlight Mutual')], ['Policy period', '2025-03-01 to 2026-03-01'], ['Liability limit', '100,000.00']])); });
  at(local(2025, 3, 14, 9, 0), () => t.decide('rq-05', s, 'accepted', 'Certificate names Maple Court as interested party.'));
  at(local(2025, 4, 8, 9, 0), () => t.firmNote(T25, PRIYA, 'Reminder: the courtyard will be repainted the week of April 21.'));
  at(local(2025, 5, 6, 9, 0), () => t.request(T25, 'rq-06', 'Vehicle registration for a parking permit', { types: ANY, due: local(2025, 5, 30, 17, 0), required: false }));
  at(local(2025, 5, 14, 18, 30), () => { s = t.submit(T25, ['rq-06'], image('ortiz-vehicle-registration.png', 110, 70, 'Vehicle registration card, valid through 2026-05-31, photographed 2025-05-14 (synthetic placeholder: no plate or VIN)')); });
  at(local(2025, 5, 16, 9, 0), () => t.decide('rq-06', s, 'accepted', 'Permit for space 12 is ready at the office.'));
  at(local(2025, 6, 17, 19, 0), () => t.say(T25, 'Sam will pick up the parking permit on Friday.'));
  at(local(2025, 7, 9, 9, 0), () => t.firmNote(T25, PRIYA, 'Annual smoke detector checks are on July 22; no action needed from you.'));
  at(local(2025, 8, 5, 9, 0), () => t.request(T25, 'rq-07', 'Pet registration and vaccination record', { due: local(2025, 8, 29, 17, 0), required: false, instructions: 'Only if you keep a pet in the unit.' }));
  at(local(2025, 8, 12, 20, 0), () => t.askWaiver('rq-07', 'No pets in the unit.'));
  // A waived decision may carry no note (decision 14).
  at(local(2025, 8, 14, 9, 0), () => t.waive('rq-07', null));
  at(local(2025, 9, 16, 9, 0), () => t.firmNote(T25, PRIYA, 'Water will be shut off on September 30 from 9:00 to 12:00 for a valve repair.'));
  at(local(2025, 10, 21, 9, 0), () => t.request(T25, 'rq-08', 'Signed smoke and carbon monoxide detector acknowledgement', { due: local(2025, 11, 7, 17, 0), instructions: 'Sign page 2 after the annual detector test in your unit.' }));
  at(local(2025, 10, 28, 19, 0), () => { s = t.submit(T25, ['rq-08'], doc('ortiz-detector-acknowledgement.pdf', 'Smoke and carbon monoxide detector acknowledgement (signed)', [['Unit', '4B'], ['Detectors tested', '2025-10-24'], ['Signed', '2025-10-28']])); });
  at(local(2025, 10, 30, 9, 0), () => t.decide('rq-08', s, 'accepted', 'Signed acknowledgement for 2025 is in your file.'));
  at(local(2025, 11, 18, 9, 0), () => t.firmNote(T25, PRIYA, 'Renewal offers for leases ending in February go out in January.'));
  at(local(2025, 12, 9, 19, 0), () => t.say(T25, 'Sam plans to renew for another year.'));

  // The renewal in 2026, then the second tenant file.
  at(local(2026, 1, 12, 10, 0), () => {
    t.open({ case_id: L26, title: 'Lease renewal, unit 4B', cutoff: local(2026, 2, 13, 17, 0) });
    t.request(L26, 'rq-09', 'Proof of income', { due: local(2026, 2, 6, 17, 0), instructions: 'Two recent pay stubs.' });
    t.request(L26, 'rq-10', 'Renters insurance renewal', { due: local(2026, 2, 13, 17, 0), instructions: 'The renewed certificate for a policy starting by March 1.' });
  });
  at(local(2026, 1, 20, 19, 0), () => { s = t.submit(L26, ['rq-09'], doc('ortiz-pay-stubs-2026-01.pdf', 'Pay stubs, two most recent periods', [['Employer', EMPLOYER], ['Gross pay per period', '2,960.00']], { kind: 'pay', data: { gross: 2960, periods: [['2025-12-16', '2025-12-31', '2025-12-31'], ['2026-01-01', '2026-01-15', '2026-01-15']] } })); });
  at(local(2026, 1, 22, 9, 0), () => t.decide('rq-09', s, 'accepted', 'Income meets the renewal requirement.'));
  at(local(2026, 2, 2, 9, 0), () => t.request(L26, 'rq-11', 'Signed renewal agreement', { due: local(2026, 2, 13, 17, 0) }));
  at(local(2026, 2, 5, 20, 0), () => { s = t.submit(L26, ['rq-11'], doc('ortiz-lease-4b-2026-renewal-signed.pdf', 'Lease renewal agreement, unit 4B (signed)', [['Term', '2026-03-01 to 2027-02-28'], ['Monthly rent', '2,236.00']], { kind: 'lease' })); });
  at(local(2026, 2, 6, 9, 0), () => { t.decide('rq-11', s, 'accepted', 'Countersigned.'); t.close(T25); });
  // Past its due time and the cutoff: accept_for_review counts the insurance renewal, marked late.
  at(local(2026, 2, 24, 19, 30), () => { s = t.submit(L26, ['rq-10'], doc('ortiz-renters-insurance-2026.pdf', 'Certificate of renters insurance (renewal)', [['Insurer', fic('Harborlight Mutual')], ['Policy period', '2026-03-01 to 2027-03-01']])); });
  at(local(2026, 2, 26, 9, 0), () => t.decide('rq-10', s, 'accepted', 'Received after the renewal deadline; accepted, since the new policy starts March 1.'));
  at(local(2026, 3, 2, 9, 0), () => { t.close(L26); t.open({ case_id: T26, title: 'Tenant file, unit 4B (2026-27 lease)' }); });
  at(local(2026, 3, 2, 9, 10), () => t.notices(true));
  at(local(2026, 3, 9, 19, 30), () => t.access(T25, 'assistant', 'view'));
  at(local(2026, 4, 14, 9, 0), () => t.firmNote(T26, PRIYA, 'The laundry room is getting new machines the week of April 27.'));
  at(local(2026, 5, 5, 9, 0), () => t.request(T26, 'rq-12', 'Vehicle registration renewal for the parking permit', { types: ANY, due: local(2026, 5, 29, 17, 0), required: false, instructions: 'The card for the registration year starting June 1, 2026.' }));
  at(local(2026, 5, 18, 18, 0), () => { s = t.submit(T26, ['rq-12'], image('ortiz-vehicle-registration-2026.png', 110, 70, 'Vehicle registration card, valid through 2026-05-31, photographed again 2026-05-18 (synthetic placeholder: no plate or VIN)')); });
  at(local(2026, 5, 20, 9, 0), () => t.decide('rq-12', s, 'needs_replacement', 'The image is the card that expires May 31; please send the new one.'));
  at(local(2026, 5, 21, 19, 0), () => { s = t.submit(T26, ['rq-12'], doc('ortiz-vehicle-registration-2026.pdf', 'Vehicle registration card, 2026 (scan)', [['Plate', '0XXX000 (placeholder)'], ['Valid through', '2027-05-31']])); });
  at(local(2026, 5, 22, 9, 0), () => t.decide('rq-12', s, 'accepted', 'Permit renewed for space 12.'));
  at(local(2026, 6, 16, 9, 0), () => t.firmNote(T26, PRIYA, 'Pool hours are now 8:00 to 21:00 for the summer.'));
  at(local(2026, 7, 14, 9, 0), () => t.firmNote(T26, PRIYA, 'Annual smoke detector checks are on July 28; no action needed from you.'));
  at(local(2026, 8, 11, 19, 0), () => t.say(T26, 'Sam is adopting a cat in September; is there a pet form?'));
  at(local(2026, 8, 13, 9, 0), () => t.request(T26, 'rq-13', 'Pet registration and vaccination record', { types: ANY, due: local(2026, 9, 30, 17, 0), instructions: 'The rabies vaccination certificate and the pet\'s name, breed and weight. We will add a pet addendum to your lease.' }));
  at(local(2026, 9, 21, 18, 0), () => { s = t.submit(T26, ['rq-13'], doc('ortiz-cat-vaccination-record.pdf', 'Pet registration and vaccination record', [['Pet', 'Domestic shorthair cat, "Miso", 4.1 kg'], ['Clinic', fic('Thistlewick Animal Clinic')], ['Rabies vaccine', '2026-09-15']])); });
  at(local(2026, 9, 23, 9, 0), () => t.decide('rq-13', s, 'accepted', 'Pet addendum added to your lease.'));
  // The detectors were replaced this year, so the acknowledgement covers the new units.
  at(local(2026, 10, 15, 9, 0), () => t.request(T26, 'rq-14', 'Signed smoke and carbon monoxide detector acknowledgement', { due: local(2026, 10, 30, 17, 0), instructions: 'Your detectors were replaced on October 13 with sealed ten-year units. Sign the acknowledgement that lists the new units.' }));
  at(local(2026, 10, 26, 20, 10), () => { s = t.submit(T26, ['rq-14'], doc('ortiz-detector-acknowledgement-2026.pdf', 'Smoke and carbon monoxide detector acknowledgement, replacement units (signed)', [['Unit', '4B'], ['Units installed', '2026-10-13, sealed ten-year battery'], ['Signed', '2026-10-26']])); });
  at(local(2026, 10, 28, 9, 30), () => t.decide('rq-14', s, 'accepted', 'Acknowledgement for the new detectors is in your file.'));
  at(local(2026, 11, 17, 9, 0), () => t.firmNote(T26, PRIYA, 'Renewal offers for leases ending in February go out in January.'));
  at(local(2026, 12, 8, 9, 0), () => t.firmNote(T26, PRIYA, 'The office is closed December 24 to January 1. Emergency maintenance is still available by phone.'));
  return { base, binding, zone: ZONES.baseline, run: t.e.run() };
}

const FAMILIES = { 'tax-intake': taxIntake, 'immigration-evidence': immigrationEvidence, baseline };
const DESCRIPTIONS = {
  'tax-intake': 'Harbor & Pine CPAs and Rowan Ellery, 2025-2026: two tax years, quarterly estimates, a corrected statement, a replacement and an extension.',
  'immigration-evidence': 'Calder Row Immigration Counsel and Wen Lin, 2025-2026: a visa extension, a petition with an evidence request cycle under archive_only, and an open adjustment of status case.',
  baseline: 'Maple Court Rentals and Sam Ortiz, 2025-2026: a lease application, its renewal and the tenant files in between.'
};
const dataset = name => ({
  dataset_id: `casefold-delivery-${name}`,
  description: `Synthetic Casefold delivery dataset, family ${name}. ${DESCRIPTIONS[name]}`,
  source: {
    source_id: 'generated', kind: 'synthetic', description: 'Fully synthetic records written by an authored agenda run through Casefold\'s own operations and events (scripts/generate-dataset.cjs); documents written by scripts/lib/documents.cjs. No website or real-person data; every file says it is synthetic.',
    uri: null, license: 'MIT', usage: 'permitted', collection: null,
    generation: { method: 'scripted', tool: 'scripts/generate-dataset.cjs', tool_version: '0.1.0', seed: SEED, parameters: { window: WINDOW, window_end: ENDS[name], time_zone: ZONES[name], agenda: 'authored, not random', body_text: 'seeded per document from the seed and the document path (scripts/lib/documents.cjs)' } }
  }
});
function build() {
  const files = new Map();
  for (const [name, make] of Object.entries(FAMILIES)) {
    const { base, binding, zone, run } = make();
    if (run.actions.some(a => Date.parse(a.at) > Date.parse(ENDS[name]))) throw Error(`${name}: an action falls after ${ENDS[name]}`);
    const header = { family: name, time_zone: zone, window: WINDOW, window_end: ENDS[name], generator: 'scripts/generate-dataset.cjs', seed: SEED, synthetic: true };
    for (const [p, c] of H.outputs(`datasets/${name}`, { base, binding, header, actions: run.actions, st: run.st, docs: run.docs })) files.set(p, c);
  }
  return files;
}
if (require.main === module) H.writeOrCheck(build(), process.argv.includes('--check'), 'Dataset', { strayRoots: H.fileDirs('datasets') });
module.exports = { build, FAMILIES: Object.keys(FAMILIES), ZONES, ENDS, MIDS, windowOf, dataset, WINDOW };
