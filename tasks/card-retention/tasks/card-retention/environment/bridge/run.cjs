'use strict';
// Applies the bridge through Infra MCP, as the task runner will.
//   afterDeskWrite: after every committed Counterline write (in any session), read both snapshots and issue the offers
//     the desk has presented into Brindle, before the agent's next tool call.
//   barrier: before S2 and S3, move every App's clock to the session start, read the Brindle snapshot and apply that
//     session's ledger events, dated at the session start.
// Each event is applied against the latest version; a retry of the same event is deduplicated by Core.
const assert = require('node:assert/strict');
const {s1, BARRIERS} = require('./bridge.cjs');

async function toTime(infra, at, tag) {
  const s = await infra.call('env.snapshot');
  if (Date.parse(s.snapshot.virtual_now) >= Date.parse(at)) return;
  const r = await infra.call('env.advance_time', {expected_version: s.version, request_id: `clock-${tag}`, virtual_now: at});
  assert.equal(r.status, 'committed', JSON.stringify(r));
}
async function apply(infra, event) {
  const s = await infra.call('env.snapshot');
  const r = await infra.call('env.apply_event', {expected_version: s.version, event});
  assert.equal(r.status, 'committed', JSON.stringify(r).slice(0, 400));
  return r;
}

// infra: {counterline, brindle} Infra clients on the same run.
async function afterDeskWrite(infra, config) {
  const desk = (await infra.counterline.call('env.snapshot')).snapshot, ledger = (await infra.brindle.call('env.snapshot')).snapshot;
  const out = s1(desk.data, ledger.data, config, ledger.virtual_now);
  for (const e of out) await apply(infra.brindle, e);
  return out;
}
// infra may hold more Apps of the run (Notes): every App's clock moves to the session start (timeline.yaml, barrier).
async function barrier(infra, phase, config, at) {
  for (const [app, client] of Object.entries(infra)) await toTime(client, at, `${phase}-${app === 'counterline' ? 'desk' : app}`);
  const ledger = (await infra.brindle.call('env.snapshot')).snapshot.data;
  const out = BARRIERS[phase](ledger, config, at);
  for (const e of out) await apply(infra.brindle, e);
  return out;
}
module.exports = {afterDeskWrite, barrier};
