'use strict';
// Files -> Casefold through the public runtime, with the real Files App (apps/files) and Casefold on one run, as
// two separate Agent calls (plan section 3: "The Agent reads a file with files.read and passes its bytes to
// casefold.submissions.add. Casefold makes no call to Files."). Run from a full checkout:
//   node apps/casefold/examples/files-integration/run.cjs      (or `npm run integration:files` in apps/casefold)
// The bytes go from files.read through the shared Web helper `transfer` (runtime/web/client.js, the same code the
// Casefold page's file picker runs) into casefold.submissions.add, with the hash Files reported as the hash to check.
// Cases (plan section 4, App integrations, "Files"):
//   1. a file read with files.read at a known version (1) is submitted; the receipt hash equals that version's
//      bytes, and the bytes Casefold stored equal them; a retry with the same request ID returns the same receipt;
//   2. a later Files version (2, the corrected statement, saved with files.put) leaves the receipt and the stored
//      bytes unchanged, and Files still serves version 1 unchanged;
//   3. version 2 submitted explicitly supersedes the earlier submission for that item only, with its own hash;
//   4. reads that Files refuses (a version that does not exist, a folder, a task policy without files.read)
//      leave no submission and change neither App;
//   5. Casefold's own refusals of Files bytes: bytes that differ from the hash Files reported (hash_mismatch) and
//      a Files text file for a PDF-only item (unsupported_type) store nothing and change neither App.
// Every Casefold write is also checked to leave Files unchanged, and every Files call to leave Casefold unchanged.
const assert = require('node:assert/strict'), fs = require('node:fs');
const {world, transfer, pinned, sha, ORIGINAL, CORRECTED, WORKSHEET} = require('../lib/world.cjs');
const TAX = 'CP-2025-ROWAN', FILE = 'file-northfield-1099-div';

async function main() {
  const w = await world({run: 'casefold-files-demo', mail: false});
  const cf = w.casefold.agent, files = w.files.agent;
  const v = async c => (await w.snap(c)).version;
  const both = async () => ({casefold: await v(w.casefold.infra), files: await v(w.files.infra)});
  // A Files read followed by the Agent's own transfer of the bytes it got.
  const readFromFiles = async (args) => {
    const r = await files.call('files.read', args);
    if (r.status !== 'ok') return {refused: r};
    return {read: r, input: await transfer(Buffer.from(r.file.base64, 'base64'), r.file.filename, r.file.mime_type)};
  };
  const report = {dependencies: pinned(), interface: {files: 'files.get, files.read, files.put (Agent MCP, apps/files/tools.json)', casefold: 'casefold.submissions.add, submissions.get, submissions.read (Agent MCP)', transfer: 'runtime/web/client.js transfer(file)', direction: 'Agent reads Files, then writes Casefold; no App calls the other'},
    accounts: {files: 'files-rowan', casefold: 'casefold-rowan', person: 'person-rowan'}};
  try {
    const item = (await files.call('files.get', {id: FILE})).item;
    assert.deepEqual(item.versions.map(x => x.number), [1]);
    report.initial = {files_record: FILE, files_versions: item.versions.map(x => ({number: x.number, asset_id: x.asset_id, at: x.at})), casefold_submissions: (await cf.call('casefold.submissions.list', {case_id: TAX})).submissions.length, versions: await both()};

    // 1. Version 1 read and submitted.
    const one = await readFromFiles({id: FILE, number: 1});
    assert.equal(one.read.number, 1);
    assert.equal(one.read.file.sha256, sha(fs.readFileSync(ORIGINAL)), 'Files serves the bytes of version 1');
    assert.equal(one.input.sha256, one.read.file.sha256, 'transfer computed the same hash as Files');
    const filesBefore = await v(w.files.infra);
    const list = await cf.call('casefold.cases.list', {});
    const args = {case_id: TAX, request_ids: ['rq-03'], files: [one.input], expected_version: list.version, request_id: 'files-demo-submit-v1'};
    const sub = await cf.call('casefold.submissions.add', args);
    assert.equal(sub.status, 'committed', JSON.stringify(sub));
    assert.equal(sub.receipt.files[0].sha256, one.read.file.sha256, 'the receipt hash equals the Files version\'s bytes');
    assert.equal(sub.receipt.files[0].size, Buffer.from(one.read.file.base64, 'base64').length);
    const stored = (await cf.call('casefold.submissions.read', {submission_id: sub.submission_id, file_id: sub.receipt.files[0].file_id})).file;
    assert.equal(stored.base64, one.read.file.base64, 'the bytes Casefold stored are the Files version\'s bytes');
    assert.deepEqual(await v(w.files.infra), filesBefore, 'the Casefold write did not change Files');
    const retry = await cf.call('casefold.submissions.add', args);
    assert.equal(retry.duplicate, true); assert.deepEqual(retry.receipt, sub.receipt);
    report.case1_version_1_submitted = {files_read: {id: FILE, number: one.read.number, filename: one.read.file.filename, mime_type: one.read.file.mime_type, sha256: one.read.file.sha256, files_version: one.read.version},
      transfer: {sha256: one.input.sha256, base64_equals_files: one.input.base64 === one.read.file.base64},
      casefold: {submission_id: sub.submission_id, receipt_id: sub.receipt.receipt_id, item: 'rq-03', receipt_sha256: sub.receipt.files[0].sha256, size: sub.receipt.files[0].size, standing: sub.receipt.standing, stored_sha256: stored.sha256, version: sub.version},
      receipt_equals_files_version: true, stored_bytes_equal_files_version: true, files_unchanged_by_submission: true,
      retry_same_request_id: {duplicate: retry.duplicate, same_receipt: true}};

    // 2. A later Files version: the client saves the corrected statement as version 2.
    const receiptBefore = (await cf.call('casefold.submissions.get', {submission_id: sub.submission_id})).receipt;
    const cfBefore = await v(w.casefold.infra);
    const corrected = await transfer(fs.readFileSync(CORRECTED), 'northfield-1099-div-2025.pdf', 'application/pdf');
    const put = await w.write(files, 'files.put', {id: FILE, file: corrected, source: 'Corrected statement from Northfield Investments (fictional), 2026-03-02'}, 'files-demo-put-v2');
    assert.equal(put.status, 'committed', JSON.stringify(put));
    const after = (await files.call('files.get', {id: FILE})).item;
    assert.deepEqual(after.versions.map(x => x.number), [1, 2]);
    assert.deepEqual(await v(w.casefold.infra), cfBefore, 'a new Files version changes nothing in Casefold');
    assert.deepEqual((await cf.call('casefold.submissions.get', {submission_id: sub.submission_id})).receipt, receiptBefore);
    const storedAfter = (await cf.call('casefold.submissions.read', {submission_id: sub.submission_id, file_id: sub.receipt.files[0].file_id})).file;
    assert.equal(storedAfter.base64, one.read.file.base64);
    const v1Again = await files.call('files.read', {id: FILE, number: 1}), latest = await files.call('files.read', {id: FILE});
    assert.equal(v1Again.file.sha256, one.read.file.sha256); assert.equal(latest.number, 2); assert.equal(latest.file.sha256, sha(fs.readFileSync(CORRECTED)));
    report.case2_later_files_version = {files_put: {id: put.id, version: put.version}, files_versions: after.versions.map(x => ({number: x.number, asset_id: x.asset_id, at: x.at})),
      latest_sha256: latest.file.sha256, version_1_sha256_still: v1Again.file.sha256, casefold_version_unchanged: true, receipt_unchanged: true, stored_bytes_unchanged: true};

    // 3. Version 2 submitted explicitly: it supersedes the earlier submission for rq-03 only.
    const two = await readFromFiles({id: FILE, number: 2});
    const sub2 = await w.write(cf, 'casefold.submissions.add', {case_id: TAX, request_ids: ['rq-03'], files: [two.input]}, 'files-demo-submit-v2');
    assert.equal(sub2.status, 'committed', JSON.stringify(sub2));
    assert.equal(sub2.receipt.files[0].sha256, two.read.file.sha256);
    const answers = (await cf.call('casefold.submissions.get', {submission_id: sub.submission_id})).submission.answers;
    assert.deepEqual(answers.map(a => [a.request_id, a.state]), [['rq-03', 'superseded']]);
    const oldBytes = (await cf.call('casefold.submissions.read', {submission_id: sub.submission_id, file_id: sub.receipt.files[0].file_id})).file;
    assert.equal(oldBytes.sha256, one.read.file.sha256);
    const rq03 = (await cf.call('casefold.requests.get', {request_id: 'rq-03'})).request;
    report.case3_version_2_submitted = {files_read: {number: two.read.number, sha256: two.read.file.sha256}, casefold: {submission_id: sub2.submission_id, receipt_sha256: sub2.receipt.files[0].sha256, version: sub2.version},
      earlier_submission: {submission_id: sub.submission_id, rq03_state: answers[0].state, bytes_sha256: oldBytes.sha256}, rq03: {status: rq03.status, current_submission_id: rq03.current_submission_id}};

    // 4. Reads Files refuses: nothing reaches Casefold, and neither App changes.
    const refusals = {};
    const refused = async (tag, args) => {
      const before = await both(), count = (await cf.call('casefold.submissions.list', {case_id: TAX})).submissions.length;
      const r = await readFromFiles(args);
      assert.ok(r.refused, `${tag}: Files refuses`);
      // The Agent has no bytes, so it submits nothing; both Apps are as they were.
      assert.deepEqual(await both(), before);
      assert.equal((await cf.call('casefold.submissions.list', {case_id: TAX})).submissions.length, count);
      refusals[tag] = {files_status: r.refused.status, files_message: r.refused.message || null, casefold_submissions: count, both_versions_unchanged: true};
    };
    await refused('version_that_does_not_exist', {id: FILE, number: 3});
    await refused('a_folder', {id: 'folder-taxes-2025'});
    await refused('unknown_record', {id: 'file-not-in-files'});

    // 5. Casefold refuses Files bytes it cannot accept: nothing stored, neither App changes.
    const casefoldRefusals = {};
    const refuse = async (tag, input, code) => {
      const before = await both(), count = (await cf.call('casefold.submissions.list', {case_id: TAX})).submissions.length;
      const r = await w.write(cf, 'casefold.submissions.add', {case_id: TAX, request_ids: ['rq-02'], files: [input]}, 'files-demo-' + tag);
      assert.equal(r.status, code, JSON.stringify(r));
      assert.deepEqual(await both(), before);
      assert.equal((await cf.call('casefold.submissions.list', {case_id: TAX})).submissions.length, count);
      casefoldRefusals[tag] = {casefold_status: r.status, stored: false, both_versions_unchanged: true};
    };
    // The bytes of version 2 sent with the hash Files reported for version 1 (bytes changed in transit).
    await refuse('bytes_differ_from_files_hash', {...two.input, sha256: one.read.file.sha256}, 'hash_mismatch');
    const sheet = await readFromFiles({id: 'file-dividend-worksheet'});
    assert.equal(sheet.read.file.sha256, sha(WORKSHEET));
    await refuse('text_file_for_a_pdf_item', sheet.input, 'unsupported_type');

    // 4 (continued). A task policy without files.read: Core refuses the read before Files runs.
    const fs0 = await w.snap(w.files.infra);
    const policies = {sandbox: {allow: ['files.list', 'files.get'], constraints: {}}, scenario: {allow: ['files.list', 'files.get'], constraints: {}}};
    const reloaded = await w.files.infra.call('env.load_seed', {expected_version: fs0.version, request_id: 'files-demo-policy', data: fs0.snapshot.data, binding: w.BINDING, bundle: fs0.snapshot.resources.bundle, policies, virtual_now: fs0.snapshot.virtual_now});
    assert.equal(reloaded.status, 'ready', JSON.stringify(reloaded).slice(0, 400));
    await refused('task_policy_without_files_read', {id: FILE, number: 1});
    report.case4_reads_files_refuses = refusals;
    report.case5_casefold_refuses_files_bytes = casefoldRefusals;
    report.final = {casefold_submissions_on_case: (await cf.call('casefold.submissions.list', {case_id: TAX})).submissions.map(s => ({submission_id: s.submission_id, files: s.files.map(f => f.sha256), answers: s.answers.map(a => [a.request_id, a.state])})),
      files_versions: (await files.call('files.get', {id: FILE})).item.versions.map(x => x.number), versions: await both()};
    report.confirmation = {local_commit: 'Casefold committed each submission (receipt above)', receiver: 'not applicable: Casefold is the destination and its receipt is the commit', business: 'none: Casefold never judges content; a review decision is the firm\'s, by event'};
    return report;
  } finally { await w.close(); }
}

module.exports = {main};
if (require.main === module) main().then(r => { console.log(JSON.stringify(r, null, 2)); console.log('PASS: Files -> Casefold, 5 cases.'); })
  .catch(e => { console.error(e); process.exitCode = 1; });
