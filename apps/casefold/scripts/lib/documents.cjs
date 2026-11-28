'use strict';
// Deterministic synthetic documents: single-page text-layer PDFs and small PNG images. Shared by
// scripts/make-files.cjs (test files), scripts/build-fixtures.cjs (scenario fixtures) and
// scripts/generate-dataset.cjs (delivery dataset). Every document says it is synthetic: each PDF opens with
// NOTE, and each PNG carries NOTE in a tEXt chunk.
//
// Generation is seeded: SEED, stated in each generated dataset record (generation.seed), together with the
// document's package path, seeds the generator for that document's body text, amounts and dates and for an
// image's pixels. The same path always gives the same bytes, and no document depends on another.
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const NOTE = 'SYNTHETIC SAMPLE for PALE Casefold tests. Not a real document.';
const SEED = 20250101;

// mulberry32, seeded from SEED and a key (the document's path).
function rng(key) {
  let seed = (SEED ^ crypto.createHash('sha256').update(String(key)).digest().readUInt32BE(0)) | 0;
  return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

function pdf(lines) {
  const esc = s => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const body = ['BT', '/F1 10 Tf', '13 TL', '60 750 Td', ...lines.map(l => `(${esc(l)}) '`), 'ET'].join('\n');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(body, 'latin1')} >>\nstream\n${body}\nendstream`
  ];
  let out = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((o, i) => { offsets.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = b => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
}
const tEXt = (keyword, text) => chunk('tEXt', Buffer.concat([Buffer.from(keyword, 'latin1'), Buffer.from([0]), Buffer.from(text, 'latin1')]));
// A plain card-shaped placeholder image: a light field, a colored header band and grey bars where text would
// be, laid out from the seeded generator, so no two images share bytes. No likeness, photo or ID number. The
// tEXt chunks say it is synthetic and what it stands for.
function png(width, height, { label, key = label } = {}) {
  if (!label) throw Error('A synthetic image needs a label');
  const r = rng(key);
  const band = [20 + Math.floor(r() * 80), 50 + Math.floor(r() * 90), 90 + Math.floor(r() * 100)];
  const bandRows = Math.floor(height * (0.15 + r() * 0.15));
  const bars = Array.from({ length: 3 + Math.floor(r() * 4) }, (_, i) => ({ y: bandRows + 6 + i * 9, x0: 6 + Math.floor(r() * 10), x1: Math.floor(width * (0.4 + r() * 0.5)) }));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x++) {
      const bar = bars.some(b => y >= b.y && y < b.y + 4 && x >= b.x0 && x < b.x1);
      row.set(y < bandRows ? band : bar ? [150, 156, 164] : [235, 238, 242], 1 + x * 3);
    }
    rows.push(row);
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), tEXt('Title', label), tEXt('Comment', NOTE),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows), { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- body text by kind of document ----------
const pick = (r, list) => list[Math.floor(r() * list.length)];
const shuffle = (r, list) => { const a = [...list]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const money = n => n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const p2 = n => String(n).padStart(2, '0');
const n4 = r => String(1000 + Math.floor(r() * 9000));
const BODY = {
  // An information return (W-2, 1098, 1099, K-1): the recipient copy's instructions.
  tax: r => shuffle(r, [
    'Copy B. For Recipient. This is important tax information and is being furnished to the IRS.',
    'If you are required to file a return, a negligence penalty may apply if this income is not reported.',
    'Recipient\'s taxpayer identification number: ***-**-0000 (masked placeholder).',
    'Account number (see instructions): ' + n4(r) + '-PLACEHOLDER.',
    'Keep this statement with your tax records. Do not attach it to your return unless instructed.',
    'For your protection, this form may show only the last four digits of your identification number.',
    'If the amounts on this statement are incorrect, contact the payer at the address shown above.',
    'A corrected statement replaces this one in full; the payer marks it CORRECTED at the top.',
    'Amounts are for the calendar year shown and may differ from monthly statements because of timing.',
    'Payer\'s federal identification number: 00-000' + n4(r) + ' (placeholder).',
    'Form furnished electronically at the recipient\'s request; a paper copy is available on request.',
    'State information, if any, is shown in the boxes at the bottom of the form.',
    'Questions about this form: call the number on the payer\'s statement, weekdays 8:00 to 18:00.',
    'Box numbers match the official form; boxes with no amount are left blank.',
    'Amounts withheld are credited to the recipient for the tax year shown on this form.',
    'Payer\'s name, street address, city, state and ZIP code are shown on the original form.',
    'This copy was produced from the payer\'s year-end file dated in January of the following year.',
    'If you received more than one form from this payer, add the amounts from each form.',
    'Do not send this form to the IRS with a payment; the payer has filed its own copy.',
    'Instructions for recipient: see the back of Copy B for an explanation of each box.',
    'FATCA filing requirement: not checked. Second TIN notice: not checked.',
    'Statement period: January 1 to December 31 of the tax year shown above.'
  ]),
  // A bank or account statement with dated entries.
  statement: r => {
    const lines = ['Date        Description                                   Amount        Balance'];
    let bal = 1500 + Math.floor(r() * 4000) + r(), m = 1 + Math.floor(r() * 3), d = 2;
    const what = ['Electronic deposit', 'Transfer to savings', 'Card purchase', 'Utility payment, autopay', 'Interest credited', 'Check deposit', 'Online transfer received', 'Insurance premium, autopay'];
    for (let i = 0; i < 14; i++) {
      const amt = (r() < 0.45 ? 1 : -1) * (20 + Math.floor(r() * 900) + Math.round(r() * 100) / 100);
      bal += amt; d += 1 + Math.floor(r() * 5); if (d > 28) { d = 2; m++; }
      lines.push(`2025-${p2(Math.min(m, 12))}-${p2(d)}  ${pick(r, what).padEnd(44)}${money(amt).padStart(10)}  ${money(bal).padStart(12)}`);
    }
    lines.push('', 'Entries are listed in posting order. Pending items are not included.', 'Report any discrepancy within 60 days of the statement date.');
    return lines;
  },
  // Pay statements: one block per pay period, with the gross pay the document's fields state.
  pay: (r, { gross = 2840, periods = [] } = {}) => {
    const lines = [];
    let ytd = 0;
    for (const [from, to, paid] of periods) {
      const fed = gross * (0.095 + r() * 0.02), ss = gross * 0.062, med = gross * 0.0145, st = gross * (0.035 + r() * 0.01), ret = gross * 0.05;
      ytd = to.slice(0, 4) === (periods[0][1] || '').slice(0, 4) ? ytd + gross : gross;
      lines.push(`Pay period ${from} to ${to}, pay date ${paid}`,
        `  Regular earnings 86.67 h  ${money(gross)}   Federal income tax -${money(fed)}   Social Security -${money(ss)}`,
        `  Medicare -${money(med)}   State income tax -${money(st)}   Retirement plan -${money(ret)}`,
        `  Medical plan -85.00   Dental plan -12.40   Vision plan -4.10   Employer retirement match ${money(ret * 0.8)} (not in net pay)`,
        `  Net pay ${money(gross - fed - ss - med - st - ret - 101.5)}   Year-to-date gross ${money(ytd)}`, '');
    }
    return lines.concat(['Direct deposit to the account on file (ending 0000, placeholder).', 'Employee ID: ' + n4(r) + ' (placeholder). Pay frequency: semi-monthly, on the 15th and the last day.',
      'Leave balances in hours as of the latest pay date: vacation ' + (40 + Math.floor(r() * 60)) + '.0, sick ' + (20 + Math.floor(r() * 40)) + '.0.',
      'Questions about this statement: contact payroll through the employee self-service portal.', 'Each statement is also available for download for 24 months after its pay date.',
      'Tax filing status on file: single, standard withholding. Changes take effect on the next pay date.', 'Pay statements are issued electronically; a printed copy is available from payroll.']);
  },
  // A payment acknowledgement (estimated tax paid online).
  payment: r => shuffle(r, [
    'Payment type: 1040-ES, estimated tax for the tax year shown.',
    'Payment method: debit from the checking account ending 0000 (placeholder).',
    'Status: settled. The amount was withdrawn on the settlement date shown above.',
    'Keep this acknowledgement number for your records; it is your proof of payment.',
    'A scheduled payment can be cancelled up to two business days before its settlement date.',
    'This acknowledgement does not show any balance due; it confirms this payment only.',
    'Payments made after 20:00 Eastern time settle on the next business day.',
    'Session reference: ' + String(10000000 + Math.floor(r() * 89999999)) + ' (placeholder).',
    'If the settlement date differs from the date you chose, it fell on a weekend or holiday.',
    'Printed from the payer\'s online account history.',
    'Taxpayer: identification number masked (***-**-0000, placeholder).',
    'Payment submitted from a browser session; confirmation e-mailed to the address on file.',
    'Bank routing number: 000000000 (placeholder). Account type: checking.',
    'The payment will appear on your bank statement as a federal tax payment.',
    'To see all payments for this tax year, view the payment history in your online account.',
    'Do not mail a voucher for a payment made electronically.',
    'Estimated payments are applied to the tax year selected when the payment was scheduled.',
    'For a payment made in error, contact the agency; the bank cannot reverse a settled tax payment.',
    'This page is a record of your own payment and is not a notice from the agency.',
    'Printed copies of this acknowledgement are not stamped or signed.'
  ]),
  // A support, employment or reference letter.
  letter: r => shuffle(r, [
    'I am writing at the request of the person named above, whom I know in a professional capacity.',
    'I have reviewed the materials provided to me and the published record, and I can speak to them directly.',
    'I base this letter on my own observation and on the documents listed in the attachment.',
    'Please contact me at the address on this letterhead if any statement here needs clarification.',
    'I have no financial interest in the outcome of this matter.',
    'This letter reflects my own views and not necessarily those of my institution.',
    'I confirm that the dates and positions stated above are accurate to the best of my knowledge.',
    'Signature on file. A wet-ink original is held by the writer and is available on request.',
    'My own work concerns related problems, which is how I first came across the work described here.',
    'I have been asked to give an independent view and have done so without reviewing any draft of this letter.',
    'The statements in this letter are based on records I have checked myself.',
    'I would be glad to answer any questions by telephone or in writing.',
    'A copy of my current curriculum vitae is enclosed separately.',
    'I have held my present position for more than ten years and supervise a research group of twelve.',
    'In my field, adoption by an agency outside the original group is an unusual mark of practical value.',
    'Nothing in this letter is confidential, and it may be shared with the agency reviewing the request.',
    'Sincerely, the writer named above. Letterhead and contact details appear on the original.',
    'Enclosures: curriculum vitae of the writer; list of documents reviewed.'
  ]),
  // An immigration agency notice or record: approval notices, I-94 records.
  uscis: r => shuffle(r, [
    'Please keep this notice for your records. It is not a visa and cannot be used for travel.',
    'Receipt number: XXX' + String(1000000000 + Math.floor(r() * 8999999999)).slice(0, 10) + ' (placeholder).',
    'If any information on this notice is incorrect, contact the issuing office within 30 days.',
    'This notice was generated from records on file on the date shown and may not reflect later changes.',
    'Any later notice about this matter will refer to the receipt number shown above.',
    'Notice type: approval notice. Section: as shown above. Page 1 of 1.',
    'The validity dates above apply only while the beneficiary maintains the stated status.',
    'An electronic copy of this notice is available through the online account of the applicant.',
    'Petitioner and beneficiary names appear as filed; spelling follows the passport.',
    'This notice does not grant any immigration status or benefit other than the one stated.',
    'Bring this notice and your passport to any interview or appointment about this matter.',
    'Do not send original documents unless a later notice asks for them.',
    'Processing times change; the current estimate is published by the agency online.',
    'If you move, report your new address within 10 days.',
    'Admission record number: 000000000A0 (placeholder).',
    'Record generated from the arrival and departure database on the date printed.',
    'The most recent admission is shown; earlier admissions are listed in the travel history.',
    'Class of admission and admit-until date are shown in the fields above.',
    'Names are printed in capital letters as they appear in the agency record.',
    'Questions about this record go to the agency office named above, not to the employer.'
  ]),
  // A county property tax bill.
  county: r => shuffle(r, [
    'Payments are credited on the date received. A postmark does not count as payment by the due date.',
    'First installment due November 1, delinquent after December 10. Second installment due February 1, delinquent after April 10.',
    'A 10 percent penalty is added to an installment that is paid after its delinquency date.',
    'Ad valorem taxes are based on the assessed value shown; fixed charges are not based on value.',
    'Fixed charges are special assessments for local services and are listed separately on this bill.',
    'Exemptions applied: none claimed for this parcel.',
    'Questions about the assessed value: contact the county assessor. Questions about payment: the tax collector.',
    'Pay online, by mail or in person. Card payments carry a processing fee charged by the card processor.',
    'If your taxes are paid through an impound or escrow account, give a copy of this bill to your lender.',
    'Office hours: Monday to Friday, 8:00 to 16:30, except public holidays.',
    'Assessed value: land and improvements as of the January 1 lien date.',
    'Tax rate area: ' + String(10000 + Math.floor(r() * 89999)) + ' (placeholder).',
    'This bill is for the fiscal year shown, July 1 to June 30.',
    'Supplemental bills, if any, are mailed separately and are not included here.',
    'Paid installments are marked with the date payment was received.',
    'Parcel number and situs address are shown at the top of each page.',
    'Keep this bill as your receipt; the county does not mail separate receipts for paid installments.',
    'A change of mailing address must be filed with the assessor in writing.'
  ]),
  // An award or grant notice.
  grant: r => shuffle(r, [
    'This notice confirms the award described above, subject to the terms of the grant agreement.',
    'Funds are released in installments against approved progress reports.',
    'The first progress report is due 180 days after the award date.',
    'Any change to the principal investigator requires the funder\'s written approval.',
    'Indirect costs are limited to the rate stated in the agreement.',
    'Award number: ' + String(2026000 + Math.floor(r() * 999)) + ' (placeholder).',
    'Publications from this work should acknowledge the funder and the award number.',
    'The project period is 24 months from the award date unless extended in writing.',
    'Questions about this notice: contact the grants office named on the letterhead.',
    'Equipment bought with award funds remains the property of the recipient institution.',
    'Unspent funds at the end of the project period are returned unless carried forward in writing.',
    'This notice is issued by the grants office and is not itself a contract.',
    'Program officer and grants specialist contacts are listed on the agreement.',
    'The award was made after review by an independent panel.',
    'Reporting templates are provided on the funder\'s website.',
    'Budget categories: personnel, field equipment, travel to monitoring sites and data services.',
    'The recipient institution accepts the award by countersigning the agreement within 30 days.',
    'A final technical report and a financial report are due 90 days after the project ends.',
    'Site visits by the program officer may be arranged with two weeks\' notice.',
    'Data produced under the award are shared under the data plan attached to the agreement.'
  ]),
  // A signature authorization (Form 8879, a 4868 authorization).
  signature: r => shuffle(r, [
    'Under penalties of perjury, I declare that I have examined the return and to the best of my knowledge it is true, correct and complete.',
    'I authorize the electronic return originator to enter or generate my signature on the return.',
    'I consent to allow my intermediate service provider and transmitter to send the return to the IRS.',
    'I understand this authorization applies only to the return for the tax year shown.',
    'Do not send this form to the IRS. The electronic return originator keeps it for three years.',
    'Taxpayer\'s signature: signed electronically (synthetic placeholder). Date: as shown above.',
    'ERO\'s EFIN/PIN: 000000 / 00000 (placeholder).',
    'Practitioner PIN method: the taxpayer entered a five-digit self-selected PIN.',
    'Spouse\'s signature: not applicable (single filer).',
    'If the return is rejected, the ERO will tell you within two days and explain how to correct it.',
    'The amounts shown are from the return as prepared on the date of this authorization.',
    'Part I amounts: adjusted gross income, total tax, federal income tax withheld and refund or amount owed.',
    'I have reviewed the summary of the return that the ERO gave me before signing.',
    'Keep a copy of this authorization with your copy of the return.',
    'Identity verification: knowledge-based check completed by the signing service.',
    'Signing service audit trail: document opened, reviewed and signed in one session.',
    'Form revision: current year. Page 1 of 1.',
    'Retain with the client file; not to be transmitted with the return.'
  ]),
  // Research papers, citation reports and the client's own statements about the work.
  paper: r => shuffle(r, [
    'Keywords: groundwater, drought, early warning, municipal water supply, stochastic models.',
    'Received ' + (2020 + Math.floor(r() * 4)) + '-0' + (1 + Math.floor(r() * 8)) + '-1' + Math.floor(r() * 9) + '; revised and accepted after peer review; published online.',
    'Corresponding author: as listed on the first page. Author affiliations are given in the footnote.',
    'Copyright the authors. Published under the journal\'s standard license.',
    'The abstract and first section are shown; the full text continues on the following pages.',
    'Data availability: model code and monitoring data are deposited in a public repository.',
    'Funding: regional water agencies and a university seed grant, acknowledged in the paper.',
    'Conflicts of interest: none declared by the authors.',
    'This page is printed from the publisher\'s site; page numbers follow the journal issue.',
    'Citation counts are taken from one scholarly index on the date shown and exclude self-citations.',
    'Figures and tables referred to on this page appear in the full paper.',
    'Section 1 sets out the problem; section 2 describes the model; section 3 reports field results.',
    'The method was tested on monitoring wells in three basins over five drought seasons.',
    'Early-warning lead time improved from about three weeks to about seven weeks in the test basins.',
    'The approach needs only the well-level data that most utilities already collect.',
    'A summary for water managers is given in the appendix.',
    'Digital object identifier: 10.0000/placeholder.' + n4(r) + '.',
    'Reviewer and editor names are not shown on the published version.'
  ]),
  // A lease or agreement.
  lease: r => shuffle(r, [
    '1. Rent is due on the first day of each month and is late after the fifth day.',
    '2. The security deposit is held as provided by law and returned within 21 days of move-out.',
    '3. Tenant keeps the smoke and carbon monoxide detectors in working order and reports any fault.',
    '4. Guests staying more than 14 consecutive days require the landlord\'s written consent.',
    '5. Landlord gives at least 24 hours\' written notice before entering, except in an emergency.',
    '6. Parking is limited to the assigned space; vehicles must be registered with the office.',
    '7. No alterations, painting or lock changes without the landlord\'s written consent.',
    '8. Renters insurance with at least 100,000.00 liability coverage is required for the term.',
    '9. Either party may end a month-to-month holdover with 30 days\' written notice.',
    '10. Quiet hours are 22:00 to 7:00 in all residential buildings.',
    '11. Pets are allowed only under a signed pet addendum.',
    '12. Tenant reports water leaks to the office the same day they are found.',
    '13. Trash and recycling go in the marked bins in the courtyard enclosure.',
    '14. Notices to the landlord are delivered to the office or through the resident portal.',
    '15. Utilities other than water and trash are in the tenant\'s name.',
    '16. Subletting is not allowed without written consent.',
    'Initials of each party appear at the foot of every page of the signed original.',
    'This agreement, its addenda and the community rules are the whole agreement between the parties.'
  ]),
  // A certificate or record: insurance certificates, vaccination records, diplomas, transcripts, forms.
  record: r => shuffle(r, [
    'This record is issued as a matter of information only and confers no rights on the holder.',
    'Issued from the records on file on the date shown. Later changes are not reflected.',
    'Verification is available from the issuing office by phone or in writing.',
    'Reference number: ' + String(100000 + Math.floor(r() * 899999)) + ' (placeholder).',
    'Prepared by: records office. Checked by: second reviewer (initials on file).',
    'Any alteration or erasure voids this record.',
    'Attachments: none, unless listed above.',
    'The holder should keep this record with other important papers.',
    'Copies made from this record are valid only if they show every page.',
    'Questions: contact the issuing office at the address on the letterhead.',
    'Issued to the person named above at that person\'s request.',
    'This copy was produced from the electronic record and needs no signature.',
    'The seal of the issuing office appears on the original.',
    'Dates are written year, month, day.',
    'Where a translation is attached, the translator\'s certification appears on its last page.',
    'A replacement copy can be ordered from the issuing office for a small fee.',
    'Information not shown on this record is held by the issuing office and is not released without consent.',
    'Record status: final.',
    'The issuing office keeps the original record for at least seven years.',
    'This record was printed on plain paper; no watermark is used on electronic copies.',
    'Corrections are made only by a new record that names the record it replaces.',
    'Holder\'s identifying details are limited to those needed for the purpose stated.'
  ])
};
const KINDS = Object.keys(BODY);

// A document: the synthetic notice, a title, labelled fields and table rows, then body text of its kind until
// it reaches about 2 KB of text, so files land in the plan's 2 to 8 KB range. One page holds 52 lines.
function document({ title, fields = [], rows = [], kind = 'record', data, key = title, minChars = 2000 }) {
  if (!BODY[kind]) throw Error(`Unknown document kind ${kind}; one of ${KINDS.join(', ')}`);
  const r = rng(key);
  const out = [NOTE, '', title, '', ...fields.map(([k, v]) => `${k}: ${v}`), ''];
  if (rows.length) out.push(...rows, '');
  const size = () => out.reduce((n, l) => n + l.length + 1, 0);
  for (const line of BODY[kind](r, data)) { if (size() >= minChars || out.length >= 52) break; out.push(line); }
  // A short document continues with a second pass of its kind's text, in a different order (pay statements
  // show only their own periods).
  if (kind !== 'pay') for (const line of BODY[kind](r, data)) { if (size() >= minChars || out.length >= 52) break; if (!out.includes(line)) out.push(line); }
  return pdf(out.slice(0, 52));
}
module.exports = { NOTE, SEED, KINDS, rng, pdf, png, document };
