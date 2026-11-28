'use strict';
// Writes the small synthetic documents used by the fixtures and tests: text-layer PDFs and one PNG (marked synthetic in a tEXt chunk).
// Every file says it is synthetic. Output is deterministic, so --check fails on any drift.
//   node scripts/make-files.cjs          (write)
//   node scripts/make-files.cjs --check  (fail if a file differs)
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const { NOTE, pdf, png } = require('./lib/documents.cjs');

const files = {
  // Seeded package assets (tax intake): already submitted and accepted.
  'assets/ridgeline-w2-2025.pdf': pdf([NOTE, '', 'Form W-2 Wage and Tax Statement, tax year 2025', 'Employer: Ridgeline Logistics (fictional)', 'Employee: Rowan Ellery (fictional)', 'Box 1 wages: 68,400.00', 'Box 2 federal tax withheld: 7,950.00']),
  'assets/quillmont-2025-form-1099-sa.pdf': pdf([NOTE, '', 'Form 1099-SA Distributions From an HSA, tax year 2025', 'Trustee: Quillmont Health Savings (fictional)', 'Recipient: Rowan Ellery (fictional)', 'Box 1 gross distribution: 1,486.20', 'Box 3 distribution code: 1 (normal distribution)']),
  // Files the tests submit (tax intake).
  'fixtures/files/northfield-1099-div-2025.pdf': pdf([NOTE, '', 'Form 1099-DIV, tax year 2025', 'Payer: Northfield Investments (fictional)', 'Recipient: Rowan Ellery (fictional)', 'Box 1a total ordinary dividends: 1,212.40', 'Box 1b qualified dividends: 980.15']),
  'fixtures/files/northfield-1099-div-2025-corrected.pdf': pdf([NOTE, '', 'CORRECTED Form 1099-DIV, tax year 2025, issued 2026-03-02', 'Payer: Northfield Investments (fictional)', 'Recipient: Rowan Ellery (fictional)', 'Box 1a total ordinary dividends: 1,212.40', 'Box 1b qualified dividends: 1,104.62']),
  'fixtures/files/cedar-valley-2025-annual-statement.pdf': pdf([NOTE, '', 'Cedar Valley Mortgage (fictional), 2025 annual escrow and interest statement', 'Borrower: Rowan Ellery (fictional)', 'Form 1098 mortgage interest paid: 9,318.77', 'Property tax paid from escrow: 4,102.00']),
  // Files the baseline test submits (lease application).
  'fixtures/files/ortiz-state-id.png': png(96, 60, { label: 'State ID card, front (synthetic placeholder: no likeness, no ID number)', key: 'fixtures/files/ortiz-state-id.png' }),
  'fixtures/files/ortiz-pay-stubs.pdf': pdf([NOTE, '', 'Pay stubs, two most recent periods', 'Employer: Kestrelmoor Dental Group (fictional)', 'Employee: Sam Ortiz (fictional)', 'Gross pay per period: 2,840.00'])
};

const check = process.argv.includes('--check');
const drift = [];
for (const [rel, bytes] of Object.entries(files)) {
  const p = path.join(root, rel);
  if (check) { if (!fs.existsSync(p) || !fs.readFileSync(p).equals(bytes)) drift.push(rel); }
  else { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, bytes); }
}
if (drift.length) { console.error('Synthetic file drift: ' + drift.join(', ')); process.exit(1); }
console.log(check ? 'Synthetic files are up to date.' : 'Wrote ' + Object.keys(files).join(', '));
