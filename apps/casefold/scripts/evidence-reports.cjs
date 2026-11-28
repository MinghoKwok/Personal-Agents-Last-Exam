'use strict';
// Runs the business tests, the browser check, the runtime check, the dataset load, the Files and Mail
// demonstrations against the real dependency Apps and the public verifier,
// and writes each result with the versions it ran against to evidence/reports/ (no run times, so a rerun on the
// same code writes the same bytes). Run from a full checkout:
//   node apps/casefold/scripts/evidence-reports.cjs
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), {execFileSync, spawnSync} = require('node:child_process');
const {pkg, root} = require('../examples/lib/run.cjs');
const OUT = path.join(pkg, 'evidence/reports');
const git = args => { try { return execFileSync('git', args, {cwd: root, encoding: 'utf8'}).trim(); } catch { return null; } };
const env = () => ({node: process.version, platform: `${os.platform()} ${os.arch()}`, app_version: require('../app.json').version,
  core_api: require('../app.json').core_api_version, commit: git(['rev-parse', '--short', 'HEAD']),
  // The App code these results came from is the commit above only when nothing outside evidence/ differs from it.
  code_matches_commit: git(['status', '--porcelain', '--', 'apps/casefold', 'runtime/registrations/casefold.json', ':!apps/casefold/evidence']) === ''});

// The saved reports must regenerate byte-identically, so values that change on every run are left out: no wall-clock
// times, no test durations, and no package hash (the package includes this evidence directory, so its hash would
// change with every report written into it).
function stable(report) {
  return JSON.parse(JSON.stringify(report, (k, v) => {
    if (k === 'verified_at') return undefined;
    if (k === 'package_sha256') return 'omitted: the package includes evidence/, so its hash changes with each report';
    if (typeof v === 'string' && /duration_ms/.test(v)) return v.split('\n').filter(l => !/duration_ms/.test(l)).join('\n');
    return v;
  }));
}

async function main() {
  fs.mkdirSync(OUT, {recursive: true});
  const written = [];
  const save = (name, command, result) => {
    fs.writeFileSync(path.join(OUT, name + '.json'), JSON.stringify({command, environment: env(), result}, null, 2) + '\n');
    written.push(name);
  };
  const tests = spawnSync(process.execPath, ['--test', 'tests/business.test.cjs'], {cwd: pkg, encoding: 'utf8'});
  const count = k => Number((tests.stdout.match(new RegExp(`^# ${k} (\\d+)`, 'm')) || [])[1] || 0);
  save('business-tests', 'cd apps/casefold && npm test', {exit_code: tests.status, tests: count('tests'), pass: count('pass'), fail: count('fail'), skipped: count('skipped')});
  const browser = await require('../tests/browser.test.cjs').main();
  save('browser-check', 'node apps/casefold/tests/browser.test.cjs', {browser: browser.browser, checks: browser.checks.length, passed: browser.passed, list: browser.checks});
  const rc = require('../examples/runtime-check.cjs');
  save('runtime-check', 'node apps/casefold/examples/runtime-check.cjs', {baseline: await rc.main(), w3_w4: await rc.lifecycle()});
  save('dataset-load', 'node apps/casefold/scripts/check-dataset.cjs', await require('./check-dataset.cjs').main());
  save('files-integration', 'node apps/casefold/examples/files-integration/run.cjs', await require('../examples/files-integration/run.cjs').main());
  save('mail-integration', 'node apps/casefold/examples/mail-integration/run.cjs', await require('../examples/mail-integration/run.cjs').main());
  const tmp = path.join(os.tmpdir(), `casefold-verify-${process.pid}.json`);
  try { execFileSync('npm', ['run', '-s', 'app:verify', '--', '--app', 'apps/casefold', '--output', tmp], {cwd: root, stdio: 'ignore'}); } catch { /* the report records failures */ }
  const v = stable(JSON.parse(fs.readFileSync(tmp, 'utf8'))); fs.rmSync(tmp, {force: true});
  const statuses = []; (function walk(o) { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === 'object') { if (typeof o.status === 'string' && ['passed', 'failed', 'skipped', 'not_run'].includes(o.status)) statuses.push(o); Object.values(o).forEach(walk); } })(v);
  const n = s => statuses.filter(x => x.status === s).length;
  save('public-verifier', 'npm run app:verify -- --app apps/casefold', {passed: n('passed'), failed: n('failed'), skipped: n('skipped'), not_run: n('not_run'), report: v});
  return written;
}
if (require.main === module) main().then(w => console.log('Wrote evidence/reports/: ' + w.map(n => n + '.json').join(', '))).catch(e => { console.error(e); process.exit(1); });
module.exports = {main};
