'use strict';
// Runs the exact package on the public runtime's Core in-process (no MCP), for the behavior Core owns:
// stored bytes through the real ctx.assets, request-ID retries and rollback. Returns null when this
// package is not inside a PALE checkout (for example when the verifier runs the business tests from a copy).
const fs = require('node:fs');
const path = require('node:path');
const pkg = path.resolve(__dirname, '..');
function runtimeRoot() {
  let dir = pkg;
  while (!fs.existsSync(path.join(dir, 'runtime/core/runtime.cjs'))) { const up = path.dirname(dir); if (up === dir) return null; dir = up; }
  return dir;
}
function core() {
  const root = runtimeRoot();
  if (!root || !fs.existsSync(path.join(root, 'runtime/registrations/casefold.json'))) return null;
  const { createRuntime } = require(path.join(root, 'runtime/core/runtime.cjs'));
  const rt = createRuntime({ registryFile: path.join(pkg, 'registry.json') });
  let state = rt.create('casefold');
  const run = (role, name, args) => { const out = rt.execute(state, role, name, args); state = out.state; return out.result; };
  return {
    get state() { return structuredClone(state); },
    read: (name, args = {}) => run('agent', name, args),
    write: (name, args, request_id) => run('agent', name, { expected_version: { epoch: state.epoch, revision: state.revision }, request_id, ...args }),
    raw: (name, args) => run('agent', name, args),
    infra: (name, args = {}) => run('infra', name, { expected_version: { epoch: state.epoch, revision: state.revision }, ...args }),
    // What MCP resources/list and resources/read would return (runtime/core/mcp.cjs uses the same calls).
    resources: () => state.resources.bundle.catalog.assets.filter(a => rt.resource(state, a.asset_id).status !== 'not_available').map(a => a.asset_id),
    resourceBytes: id => rt.resourceBytes(state, id),
    validateBundle: (edit = b => b) => rt.execute(state, 'infra', 'env.validate_bundle', { data: state.data, bundle: edit(structuredClone(state.resources.bundle)) }).result
  };
}
module.exports = { core };
