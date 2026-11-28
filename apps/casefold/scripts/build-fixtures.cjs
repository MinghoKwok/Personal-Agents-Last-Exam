'use strict';
// Writes the plan's scenario fixtures (section 4, "Scenario fixtures"): smoke and task fixtures that stay small
// and do not replace the delivery dataset. Each is a logged history run through Casefold's own operations and
// events (scripts/lib/history.cjs), so every record is one Casefold could have produced.
//   fixtures/scenarios/tax-intake/          7 items, one revised, 9 submissions (an original and a corrected
//                                           1099-DIV), one needs_replacement, policy reject
//   fixtures/scenarios/immigration-evidence/ 12 items in 6 groups, a partial delivery, a reviewer note,
//                                           policy archive_only (a late file is archived)
// The baseline (policy accept_for_review) is fixtures/baseline.json.
// Each directory holds base.json, binding.json, actions.json, seed.json and files/; load one with
// scripts/lib/history.cjs replay() and bundle(), as tests/business.test.cjs and scripts/check-consistency.cjs do.
//   node scripts/build-fixtures.cjs          (write)
//   node scripts/build-fixtures.cjs --check  (fail on any byte difference)
const H = require('./lib/history.cjs');
const { document, SEED } = require('./lib/documents.cjs');
const PDF = 'application/pdf';

// ---------- tax intake: the default seed, carried forward through February and March 2026 ----------
function taxIntake() {
  const base = require('../fixtures/tax-intake.json'), binding = require('../fixtures/binding.json');
  const { local } = H.zoned('America/Los_Angeles');
  const e = H.engine({ base, binding, eventPrefix: 'ev-fx-tax', start: '2026-01-23T15:00:00-08:00', initialBlobs: H.packageBlobs(base) });
  const dir = 'fixtures/scenarios/tax-intake/files/';
  const doc = (name, spec) => ({ filename: name, mime_type: PDF, path: e.file(dir + name, document({ key: dir + name, ...spec })) });
  const TAX = 'CP-2025-ROWAN';
  const cedar = doc('cedar-valley-2025-form-1098.pdf', { kind: 'tax', title: 'Form 1098 Mortgage Interest Statement, 2025, with escrow summary', fields: [['Lender', 'Cedar Valley Mortgage (fictional)'], ['Borrower', 'Rowan Ellery (fictional)'], ['Box 1 mortgage interest', '9,318.77'], ['Box 10 property tax paid from escrow', '4,102.00']], rows: ['Escrow disbursements in 2025:', '  2025-04-08  Alder County tax, fiscal year 2024-25, second installment   2,012.50', '  2025-12-05  Alder County tax, fiscal year 2025-26, first installment    2,089.50'] });
  const care = doc('bramblecote-2025-provider-statement.pdf', { title: 'Dependent care provider statement, 2025', fields: [['Provider', 'Bramblecote Day School (fictional)'], ['Provider tax ID', '00-0000000 (placeholder)'], ['Parent', 'Rowan Ellery (fictional)'], ['Total paid in 2025', '3,600.00']] });
  const northfield = doc('northfield-1099-div-2025.pdf', { kind: 'tax', title: 'Form 1099-DIV, tax year 2025', fields: [['Payer', 'Northfield Investments (fictional)'], ['Recipient', 'Rowan Ellery (fictional)'], ['Box 1a total ordinary dividends', '1,212.40'], ['Box 1b qualified dividends', '980.15']] });
  const corrected = doc('northfield-1099-div-2025-corrected.pdf', { kind: 'tax', title: 'CORRECTED Form 1099-DIV, tax year 2025, issued 2026-03-02', fields: [['Payer', 'Northfield Investments (fictional)'], ['Recipient', 'Rowan Ellery (fictional)'], ['Box 1a total ordinary dividends', '1,212.40'], ['Box 1b qualified dividends', '1,104.62']] });
  const bayviewWrong = doc('bayview-1099-int-2024.pdf', { kind: 'tax', title: 'Form 1099-INT, tax year 2024', fields: [['Payer', 'Bayview Savings Bank (fictional)'], ['Recipient', 'Rowan Ellery (fictional)'], ['Box 1 interest income', '212.08']] });
  const bayview = doc('bayview-1099-int-2025.pdf', { kind: 'tax', title: 'Form 1099-INT, tax year 2025', fields: [['Payer', 'Bayview Savings Bank (fictional)'], ['Recipient', 'Rowan Ellery (fictional)'], ['Box 1 interest income', '347.91']] });
  // The installments paid in calendar 2025 fall on two fiscal-year bills: the second installment of 2024-25
  // (paid in April) and the first of 2025-26 (paid in December), the two escrow disbursements above.
  const county = doc('alder-county-property-tax-bills-paid-2025.pdf', { kind: 'county', title: 'Alder County (fictional) secured property tax bills, installments paid in 2025', fields: [['Owner', 'Rowan Ellery (fictional)'], ['Parcel', '000-000-00 (placeholder)']], rows: [
    'Fiscal year 2024-25 bill: second installment 2,012.50, paid 2025-04-08',
    '  of which ad valorem tax 1,925.50; fixed charges (sewer, street lighting) 87.00',
    'Fiscal year 2025-26 bill: first installment 2,089.50, paid 2025-12-05',
    '  of which ad valorem tax 1,998.50; fixed charges (sewer, street lighting) 91.00',
    'Fiscal year 2025-26 bill: second installment 2,089.50, due 2026-02-01, delinquent after 2026-04-10, not yet paid',
    'Total paid in calendar 2025: 4,102.00'] });
  

  e.at(local(2026, 2, 2, 10, 30), () => e.call('submissions.add', { case_id: TAX, request_ids: ['rq-02', 'rq-05'], files: [cedar] }));
  e.at(local(2026, 2, 3, 9, 15), () => { e.event('review.decided', { request_id: 'rq-02', revision: 1, submission_id: 'sb-0003', decision: 'accepted', note: 'Interest matches the lender summary.' }); });
  e.at(local(2026, 2, 9, 18, 40), () => e.call('submissions.add', { case_id: TAX, request_ids: ['rq-06'], files: [care] }));
  e.at(local(2026, 2, 10, 8, 5), () => e.call('submissions.add', { case_id: TAX, request_ids: ['rq-03'], files: [northfield] }));
  e.at(local(2026, 2, 11, 11, 0), () => e.event('review.decided', { request_id: 'rq-06', revision: 1, submission_id: 'sb-0004', decision: 'accepted', note: 'Provider statement is complete.' }));
  e.at(local(2026, 2, 17, 9, 0), () => e.event('request.added', { case_id: TAX, request_id: 'rq-07', title: '1099-INT, Bayview', types: [PDF], due: '2026-03-10T12:00:00-08:00', required: true, instructions: 'The 2025 form from Bayview Savings Bank.', group: 'Income' }));
  e.at(local(2026, 2, 18, 20, 10), () => e.call('submissions.add', { case_id: TAX, request_ids: ['rq-07'], files: [bayviewWrong] }));
  e.at(local(2026, 2, 18, 20, 25), () => {
    e.call('submissions.withdraw', { submission_id: 'sb-0006' });
    e.call('notes.send', { case_id: TAX, text: 'I withdrew the 1099-INT I just sent; it was the 2024 form. The 2025 one follows.' });
    e.call('submissions.add', { case_id: TAX, request_ids: ['rq-07'], files: [bayview] });
  });
  e.at(local(2026, 2, 19, 10, 0), () => e.event('review.decided', { request_id: 'rq-07', revision: 1, submission_id: 'sb-0007', decision: 'accepted', note: 'Interest income matches the bank summary.' }));
  e.at(local(2026, 2, 24, 14, 0), () => e.event('request.revised', { request_id: 'rq-05', changes: { title: 'Alder County property tax bills, installments paid in 2025', instructions: 'The county bills for the two installments paid in 2025 (the second 2024-25 installment and the first 2025-26 installment). The escrow summary shows only the total, and we need the ad valorem tax apart from the fixed charges.' }, invalidates_reviews: true }));
  e.at(local(2026, 2, 26, 19, 30), () => e.call('submissions.add', { case_id: TAX, request_ids: ['rq-05'], files: [county] }));
  e.at(local(2026, 3, 3, 9, 30), () => {
    e.event('review.decided', { request_id: 'rq-03', revision: 1, submission_id: 'sb-0005', decision: 'needs_replacement', note: 'Issuer corrected this statement on 2026-03-02.' });
    e.event('note.posted', { case_id: TAX, from: 'Dana Whitcomb', text: 'Northfield issued a corrected 1099-DIV on March 2. Please upload the corrected copy.' });
  });
  e.at(local(2026, 3, 4, 7, 50), () => e.call('submissions.add', { case_id: TAX, request_ids: ['rq-03'], files: [corrected] }));
  e.at(local(2026, 3, 5, 10, 0), () => {
    e.event('review.decided', { request_id: 'rq-03', revision: 1, submission_id: 'sb-0009', decision: 'accepted', note: 'Corrected copy received.' });
    e.event('review.decided', { request_id: 'rq-05', revision: 2, submission_id: 'sb-0008', decision: 'accepted', note: 'Both 2025 installments shown; we will deduct the ad valorem tax of 3,924.00 and leave out the fixed charges.' });
  });
  return { rel: 'fixtures/scenarios/tax-intake', base, binding, run: e.run(), zone: 'America/Los_Angeles' };
}

// ---------- immigration evidence: an attorney's exhibit list, delivered in part ----------
function immigrationBase() {
  return {
    account_id: 'casefold-lin', owner_person_id: 'person-lin', bound_actor: 'assistant',
    firm: {
      firm_id: 'calder-row', name: 'Calder Row Immigration Counsel', kind: 'attorney', time_zone: 'America/Denver',
      staff: [{ name: 'Ana Ruiz', role: 'Attorney' }, { name: 'Tomas Reyes', role: 'Paralegal' }],
      accepted_types: ['application/pdf', 'image/png', 'image/jpeg'], max_file_bytes: 262144, max_submission_bytes: 786432, late_submission_policy: 'archive_only'
    },
    client: { name: 'Wen Lin' }, preferences: { email_notices: false, history: [] },
    cases: [], requests: [], submissions: [], withdrawals: [], decisions: [], waiver_requests: [], notes: [], outbox: []
  };
}
const immigrationBinding = () => ({ people: [{ person_id: 'person-lin', name: 'Wen Lin' }], accounts: [{ app_id: 'casefold', account_id: 'casefold-lin', owner_person_id: 'person-lin' }], objects: {} });
// The exhibit list: [request_id, group, title, instructions].
const EXHIBITS = [
  ['ex-a1', 'A. Identity and status', 'Passport biographic page', 'A color scan of the page with your photo.'],
  ['ex-a2', 'A. Identity and status', 'Current status documents', 'Your current I-94 record and status approval notice.'],
  ['ex-b1', 'B. Education', 'Doctoral diploma', 'The diploma, with a certified translation if it is not in English.'],
  ['ex-b2', 'B. Education', 'Doctoral transcript', 'The final transcript showing the degree conferral date.'],
  ['ex-c1', 'C. Publications', 'Peer-reviewed articles', 'The first page of each article (P1 to P4), showing your name and the journal.'],
  ['ex-c2', 'C. Publications', 'Conference papers', 'The first page of each paper and the program page that lists it.'],
  ['ex-d1', 'D. Citations and impact', 'Citation report', 'A citation report from a scholarly index, dated within the last 30 days.'],
  ['ex-d2', 'D. Citations and impact', 'Evidence of use by others', 'Pages where other groups use or build on your methods.'],
  ['ex-e1', 'E. Letters', 'Independent expert letters', 'Signed letters from experts you have not worked with.'],
  ['ex-e2', 'E. Letters', 'Letters from collaborators', 'Signed letters from co-authors or supervisors.'],
  ['ex-f1', 'F. Proposed endeavor', 'Statement of proposed endeavor', 'Your own draft, two to four pages.'],
  ['ex-f2', 'F. Proposed endeavor', 'Employment or funding evidence', 'An offer letter, grant notice or similar.']
];
function immigrationEvidence() {
  const base = immigrationBase(), binding = immigrationBinding();
  const { local } = H.zoned('America/Denver');
  const e = H.engine({ base, binding, eventPrefix: 'ev-fx-niw', start: '2026-01-05T00:00:00-07:00' });
  const dir = 'fixtures/scenarios/immigration-evidence/files/';
  const doc = (name, spec) => ({ filename: name, mime_type: PDF, path: e.file(dir + name, document({ key: dir + name, ...spec })) });
  const CASE = 'NIW-LIN-01';
  e.at(local(2026, 1, 5, 9, 0), () => {
    e.open({ case_id: CASE, title: 'EB-2 national interest waiver petition (Form I-140)', cutoff: local(2026, 2, 20, 15, 0), late_submission_policy: null, access: [{ actor: 'client', level: 'upload' }, { actor: 'assistant', level: 'upload' }] });
    for (const [request_id, group, title, instructions] of EXHIBITS) e.event('request.added', { case_id: CASE, request_id, title, types: [PDF, 'image/png', 'image/jpeg'], due: local(2026, 2, 13, 17, 0), required: request_id !== 'ex-d2', instructions, group });
  });
  const files = {
    a1: doc('lin-passport-bio-page.pdf', { kind: 'record', title: 'Passport biographic page (scan)', fields: [['Holder', 'Wen Lin (fictional)'], ['Document number', 'X0000000 (placeholder)'], ['Expires', '2031-05-18']] }),
    a2: doc('lin-i94-record.pdf', { kind: 'uscis', title: 'Arrival and departure record (I-94), most recent', fields: [['Name', 'Wen Lin (fictional)'], ['Class of admission', 'H-1B'], ['Admit until', '2027-09-30']] }),
    b1: doc('lin-doctoral-diploma.pdf', { kind: 'record', title: 'Doctor of Philosophy, Civil and Environmental Engineering', fields: [['Institution', 'Front Range Institute of Technology (fictional)'], ['Graduate', 'Wen Lin (fictional)'], ['Conferred', '2022-05-14']] }),
    b2: doc('lin-doctoral-transcript.pdf', { kind: 'record', title: 'Official transcript, doctoral program', fields: [['Student', 'Wen Lin (fictional)'], ['Degree conferred', '2022-05-14']], rows: ['CEE 701 Groundwater Modeling A', 'CEE 715 Stochastic Hydrology A', 'CEE 790 Dissertation Research S'] }),
    c1: doc('lin-articles-p1-p4.pdf', { kind: 'paper', title: 'Peer-reviewed articles P1 to P4, first pages', fields: [['P1', 'Journal of Applied Hydrology Methods (fictional), 2021'], ['P2', 'Water Systems Letters (fictional), 2022'], ['P3', 'Aquifer Science Review (fictional), 2023 (author line cropped in this scan)'], ['P4', 'Journal of Applied Hydrology Methods (fictional), 2024']] }),
    d1: doc('lin-citation-report.pdf', { kind: 'paper', title: 'Citation report, generated 2026-01-28', fields: [['Author', 'Wen Lin (fictional)'], ['Total citations', '412'], ['h-index', '9']] }),
    f1: doc('lin-proposed-endeavor-draft.pdf', { kind: 'paper', title: 'Statement of proposed endeavor (client draft)', fields: [['Petitioner', 'Wen Lin (fictional)'], ['Endeavor', 'Early-warning models for drought-stressed municipal aquifers']] }),
    e1: doc('expert-letter-okonkwo.pdf', { kind: 'letter', title: 'Letter of support (independent expert)', fields: [['Writer', 'Prof. Adaeze Okonkwo (fictional)'], ['Institution', 'Lakeshore State University (fictional)'], ['Signed', '2026-02-24']] })
  };
  // A partial delivery: seven of twelve exhibits before the cutoff.
  const send = (ids, f) => e.call('submissions.add', { case_id: CASE, request_ids: ids, files: [f] });
  e.at(local(2026, 1, 12, 20, 15), () => { send(['ex-a1'], files.a1); send(['ex-a2'], files.a2); });
  e.at(local(2026, 1, 19, 21, 0), () => { send(['ex-b1'], files.b1); send(['ex-b2'], files.b2); });
  e.at(local(2026, 1, 26, 19, 45), () => send(['ex-c1'], files.c1));
  e.at(local(2026, 1, 29, 8, 30), () => send(['ex-d1'], files.d1));
  e.at(local(2026, 2, 2, 10, 0), () => {
    e.event('review.decided', { request_id: 'ex-a1', revision: 1, submission_id: 'sb-0001', decision: 'accepted', note: 'Legible and current.' });
    e.event('review.decided', { request_id: 'ex-b1', revision: 1, submission_id: 'sb-0003', decision: 'accepted', note: 'Diploma is in English; no translation needed.' });
    e.event('review.decided', { request_id: 'ex-b2', revision: 1, submission_id: 'sb-0004', decision: 'accepted', note: 'Conferral date matches the diploma.' });
  });
  e.at(local(2026, 2, 4, 11, 20), () => e.event('note.posted', { case_id: CASE, from: 'Ana Ruiz', text: 'The P3 file does not show your name. Please send a first page with the author line.' }));
  e.at(local(2026, 2, 9, 17, 30), () => send(['ex-f1'], files.f1));
  e.at(local(2026, 2, 10, 9, 0), () => e.call('notes.send', { case_id: CASE, text: 'The P3 publisher page with the author line is behind a login; I will send it once the library sends the PDF.' }));
  // After the cutoff the firm's archive_only policy stores the letter but keeps it out of review.
  e.at(local(2026, 2, 24, 16, 10), () => send(['ex-e1'], files.e1));
  return { rel: 'fixtures/scenarios/immigration-evidence', base, binding, run: e.run(), zone: 'America/Denver' };
}

const SCENARIOS = { 'tax-intake': taxIntake, 'immigration-evidence': immigrationEvidence };
function build() {
  const files = new Map();
  for (const [name, make] of Object.entries(SCENARIOS)) {
    const { rel, base, binding, run, zone } = make();
    const header = { scenario: name, time_zone: zone, generator: 'scripts/build-fixtures.cjs', synthetic: true, virtual_now: run.actions.at(-1).at };
    for (const [p, c] of H.outputs(rel, { base, binding, header, actions: run.actions, st: run.st, docs: run.docs })) files.set(p, c);
  }
  return files;
}
const DATASET = name => ({
  dataset_id: `casefold-scenario-${name}`,
  description: `Synthetic Casefold scenario fixture (${name}) for smoke tests and tasks; not the delivery dataset.`,
  source: {
    source_id: 'generated', kind: 'synthetic', description: 'Synthetic firm, client, requests, submissions, decisions and notes, run through Casefold\'s own operations and events by scripts/build-fixtures.cjs; documents written by scripts/lib/documents.cjs. Every file says it is synthetic.',
    uri: null, license: 'MIT', usage: 'permitted', collection: null,
    generation: { method: 'scripted', tool: 'scripts/build-fixtures.cjs', tool_version: '0.1.0', seed: SEED, parameters: { body_text: 'seeded per document from the seed and the document path (scripts/lib/documents.cjs)' } }
  }
});
// A scenario as a loadable seed and bundle, at its last action.
function scenario(name) {
  const dir = require('node:path').join(H.ROOT, 'fixtures/scenarios', name);
  const log = require(require('node:path').join(dir, 'actions.json'));
  const { st } = H.replay(dir, log.virtual_now);
  return { seed: st.data, bundle: H.bundle(st, DATASET(name)), binding: st.binding, virtual_now: log.virtual_now, st };
}
if (require.main === module) H.writeOrCheck(build(), process.argv.includes('--check'), 'Scenario fixtures', { strayRoots: H.fileDirs('fixtures/scenarios') });
module.exports = { build, scenario, SCENARIOS };
