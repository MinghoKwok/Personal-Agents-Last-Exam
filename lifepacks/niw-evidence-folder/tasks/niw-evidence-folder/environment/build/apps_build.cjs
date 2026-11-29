'use strict';
// Task #106 (niw-evidence-folder): builds the Casefold history with Casefold's own code and validates the other App seeds.
// Writes no file. stdin: {root, casefold: {base, binding, event_prefix, start, steps, dataset}, docs: {path: base64}, seeds: {name: text},
// binding, virtual_now (the S1 start, the time the seeds are loaded at)}, all from make_records.py. stdout: {files: {name: text}, log: [line]}.
//
// Casefold (apps/casefold, 0.1.0): the agenda runs through scripts/lib/history.cjs engine(), which applies each step with
// plugin.handleTool (Agent writes) or plugin.applyEvent (firm events), gives every record its seq and every firm record the event ID
// `${event_prefix}-NNNN`, and runs validate() (seed schema, validateSeed replay, file records against their bytes, per-App budget)
// after every step. A case opening is the one record the engine writes directly (open_case), as Casefold's own fixtures do.
// Mail (examples/apps/mail 1.3.0), Files (apps/files 1.0.0) and Notes (apps/notes 1.0.0): seed schema and plugin.validateSeed.
const fs = require('node:fs');
const path = require('node:path');

const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const ROOT = input.root;
const CF = path.join(ROOT, 'apps', 'casefold');
const H = require(path.join(CF, 'scripts', 'lib', 'history.cjs'));
const { compile } = require(path.join(CF, 'tests', 'schema-validator.cjs'));
const log = [];
const ok = (cond, what) => { if (!cond) throw Error('apps_build: ' + what); };

// ---------- Casefold ----------
const plan = input.casefold;
const bytes = rel => { ok(input.docs[rel] !== undefined, 'no document ' + rel); return Buffer.from(input.docs[rel], 'base64'); };
const e = H.engine({ base: plan.base, binding: plan.binding, eventPrefix: plan.event_prefix, start: plan.start });
for (const s of plan.steps) {
  e.at(s.at, () => {
    if (s.do === 'open') e.open(s.case);
    else if (s.do === 'event') e.event(s.op, s.payload);
    else if (s.do === 'call') {
      const args = structuredClone(s.args);
      if (args.files) args.files = args.files.map(f => ({ filename: f.filename, mime_type: f.mime_type, path: e.file(f.path, bytes(f.path)) }));
      e.call(s.name, args);
    } else throw Error('unknown step ' + s.do);
  });
}
const run = e.run();
const header = { scenario: 'niw-evidence-folder', time_zone: plan.base.firm.time_zone, generator: 'lifepacks/niw-evidence-folder/.../make_records.py via apps_build.cjs',
  synthetic: true, virtual_now: run.actions.at(-1).at };
const b = H.bundle(run.st, plan.dataset);
const files = {
  'base.json': H.json(plan.base), 'binding.json': H.json(plan.binding), 'actions.json': H.json({ ...header, actions: run.actions }),
  'seed.json': H.json(run.st.data), 'bundle.json': H.json({ note: 'Core bundle without blobs: check_apps.cjs adds each asset\'s bytes from its storage.path (a workspace path).', dataset: b.dataset, catalog: b.catalog })
};
const seqs = [];
const walk = v => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') { if (Number.isInteger(v.seq)) seqs.push(v.seq); Object.values(v).forEach(walk); } };
walk(run.st.data);
const maxSeq = Math.max(...seqs);
const distinct = [...new Set(seqs)].sort((x, y) => x - y);
ok(distinct.length === maxSeq && distinct.every((v, i) => v === i + 1), 'seq runs 1..N without gaps');
const eventIds = run.actions.filter(a => a.type === 'event').map(a => a.event.event_id);
ok(eventIds.every((id, i) => id === `${plan.event_prefix}-${String(i + 1).padStart(4, '0')}`), 'event IDs follow the engine numbering');
log.push(`casefold history OK: ${run.actions.length} actions through handleTool/applyEvent, validateSeed after each; seq 1..${maxSeq}; `
  + `${run.st.data.cases.length} cases, ${run.st.data.requests.length} items, ${run.st.data.submissions.length} submissions, ${b.catalog.assets.length} stored files`);

// ---------- Mail, Files, Notes seeds ----------
const APPS = { mail: path.join(ROOT, 'examples', 'apps', 'mail'), files: path.join(ROOT, 'apps', 'files'), notes: path.join(ROOT, 'apps', 'notes') };
for (const [name, text] of Object.entries(input.seeds)) {
  const app = name.split('/')[0], dir = APPS[app];
  const plugin = require(path.join(dir, 'plugin.cjs'));
  const valid = compile(require(path.join(dir, 'schemas', 'seed.schema.json')), path.join(dir, 'schemas'));
  const data = JSON.parse(text);
  ok(valid(data), `${name}: seed schema`);
  plugin.validateSeed(Object.freeze({ app_id: app, role: 'infra', virtual_now: input.virtual_now, binding: input.binding }), data);
  log.push(`${name}: ${app} seed schema and validateSeed OK (${plugin.records(data).length} records)`);
}
process.stdout.write(JSON.stringify({ files, log }));
