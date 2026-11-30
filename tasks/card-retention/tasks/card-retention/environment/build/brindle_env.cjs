'use strict';
// Loads Brindle Card v1 (apps/brindle, PR #182 head dad3e56) read-only, with the task's own binding.
// Brindle's dev/replay.cjs and tests/harness.cjs read the binding from apps/brindle/fixtures/binding.json, which binds
// only brindle-riley. Jordan's account is brindle-jordan, so this module puts the task binding in Node's module cache
// under that path before either file is loaded. No file under apps/brindle is read for writing or changed.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ROOT = path.resolve(__dirname, '../../../../../..');
// The real path: Node keys its module cache by real path, so a symlinked BRINDLE_DIR must resolve before the cache entry is set.
const BRINDLE = fs.realpathSync(process.env.BRINDLE_DIR || path.join(ROOT, 'apps', 'brindle'));
const TASK = path.resolve(__dirname, '../..');
const WS = path.join(TASK, 'environment', 'workspace');

// The Brindle part of the task binding: Jordan and the Brindle account (the full binding is workspace/binding.json).
const BINDING = {people: [{person_id: 'person-jordan', name: 'Jordan'}], objects: {},
  accounts: [{app_id: 'brindle', account_id: 'brindle-jordan', owner_person_id: 'person-jordan'}]};
const file = path.join(BRINDLE, 'fixtures', 'binding.json');
if (require.cache[file] && require.cache[file].exports !== BINDING) throw new Error('Brindle was loaded before the task binding was set.');
const m = new Module(file, module);
Object.assign(m, {filename: file, loaded: true, exports: BINDING});
require.cache[file] = m;

const load = rel => require(path.join(BRINDLE, rel));
const readJson = rel => JSON.parse(fs.readFileSync(path.join(WS, rel), 'utf8'));
module.exports = {ROOT, BRINDLE, TASK, WS, BINDING, load, readJson,
  replay: () => load('dev/replay.cjs'), harness: () => load('tests/harness.cjs'), views: () => load('src/views.cjs'), plugin: () => load('plugin.cjs')};
