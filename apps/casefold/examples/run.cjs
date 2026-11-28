'use strict';
// Shows one firm event and one submission changing business state: the firm adds rq-07, the client's
// assistant submits the Northfield 1099-DIV for rq-03 and gets a receipt with the SHA-256 Casefold computed.
const assert = require('node:assert/strict');
const { fixture, file } = require('../tests/harness.cjs');
const f = fixture();
const before = f.call('casefold.cases.get', { case_id: 'CP-2025-ROWAN' }).case.items.map(i => [i.request_id, i.status]);
f.event(require('./scenario.json'));
const out = f.call('casefold.submissions.add', { case_id: 'CP-2025-ROWAN', request_ids: ['rq-03'], files: [file('fixtures/files/northfield-1099-div-2025.pdf', 'application/pdf')] });
const after = f.call('casefold.cases.get', { case_id: 'CP-2025-ROWAN' }).case.items.map(i => [i.request_id, i.status]);
assert.notDeepEqual(before, after);
console.log(JSON.stringify({ app: 'casefold', before, after, receipt: out.receipt }, null, 2));
