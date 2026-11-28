'use strict';
// Writes contribution/assets.catalog.json and contribution/dataset.json for the package's default seed
// (fixtures/tax-intake.json): one package asset per seeded submission file, with size and SHA-256 taken
// from the bytes under assets/. --check fails on drift, or if a seeded file record disagrees with its bytes.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const manifest = require('../app.json');
const seed = require(path.join(root, manifest.fixtures.seed));
const plugin = require('../plugin.cjs');
const DATASET = 'casefold-tax-intake';

const problems = [];
const assets = [];
for (const s of seed.submissions) for (const f of s.files) {
  const rel = 'assets/' + f.filename;
  const bytes = fs.readFileSync(path.join(root, rel));
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  if (sha !== f.sha256 || bytes.length !== f.size) problems.push(`${f.file_id}: record size/SHA-256 differ from ${rel}`);
  assets.push({
    schema_version: 'pale.asset-descriptor.v1', asset_id: f.asset_id, scope: { level: 'package', app_id: manifest.app_id },
    roles: ['content.attachment'], subjects: [{ app_id: manifest.app_id, account_id: seed.account_id, object_type: 'submission', object_id: s.submission_id }],
    mime_type: f.mime_type, availability: { status: 'ready' }, storage: { adapter: 'storage.file', path: rel, packaging: 'bundled' },
    integrity: { bytes: bytes.length, sha256: sha }, provenance: { dataset_id: DATASET, source_ids: ['authored'] },
    publication: 'restricted', access: { audience: ['agent'], rule: 'parent_object' }, media: {}, extensions: []
  });
}
const catalog = { schema_version: 'pale.asset-catalog.v1', catalog_id: 'casefold-assets', app_id: manifest.app_id, dataset_ref: 'dataset.json', assets, extensions: [] };
const dataset = {
  schema_version: 'pale.dataset.v1', dataset_id: DATASET, version: '0.1.0',
  description: 'Hand-authored synthetic tax-intake case (one firm, one client) with two small text-layer PDFs, for reproducible acceptance; not a benchmark task.',
  record_source_ids: ['authored'],
  sources: [{
    source_id: 'authored', kind: 'synthetic', description: 'Manually authored synthetic firm, cases, request items, submissions and review decisions; PDFs written by scripts/make-files.cjs. No external collection; every file says it is synthetic.',
    uri: null, license: 'MIT', usage: 'permitted', collection: null,
    generation: { method: 'manual', tool: 'PALE fixture authoring and scripts/make-files.cjs', tool_version: '0.1.0', seed: null, parameters: {} }
  }],
  transformations: ['Timestamps in the firm time zone (America/Los_Angeles); file sizes and SHA-256 computed from the bytes.'],
  expected_counts: { records: plugin.records(seed).length, assets: assets.length },
  quality_policy: { duplicate_records: 'reject', duplicate_assets: 'allow', missing_assets: 'allow_declared' },
  review: { status: 'pending', reviewer: null, notes: 'Automatic checks do not replace human provenance and realism review.' }
};
const outputs = { 'contribution/assets.catalog.json': catalog, 'contribution/dataset.json': dataset };
const check = process.argv.includes('--check');
for (const [rel, value] of Object.entries(outputs)) {
  const p = path.join(root, rel), content = JSON.stringify(value, null, 2) + '\n';
  if (check) { if (!fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== content) problems.push('drift: ' + rel); }
  else fs.writeFileSync(p, content);
}
if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
console.log(check ? 'Catalog and dataset are up to date.' : 'Wrote ' + Object.keys(outputs).join(', '));
