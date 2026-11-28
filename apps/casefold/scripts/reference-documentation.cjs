'use strict';
// Crops the TaxDome reference screenshots (plan section 4, "Reference comparison plan") out of three public
// TaxDome Help Center articles that the contributor saved as PDF with an ordinary browser on 2026-11-28.
// This environment cannot read help.taxdome.com (a Cloudflare challenge; see scripts/reference-capture.cjs),
// so the articles were captured by hand. The PDFs are not in the repository (they are TaxDome's pages); a
// maintainer can save the same public articles as PDF and run:
//   node apps/casefold/scripts/reference-documentation.cjs <article.pdf> [<article.pdf> ...]
// Each PDF is recognised by its SHA-256 (any order). For each one the script renders one fixed page at a fixed
// resolution, crops one fixed pixel box (the article's product screenshot, without the help center around it)
// straight to JPEG with poppler's pdftoppm, checks the phrases the comparison cites against the PDF text
// (pdftotext), and writes the record into evidence/reference/capture.json under `documentation`.
// Not part of `npm run evidence`: it needs the PDFs. scripts/reference-manifest.cjs builds the comparison from the
// record without them. A PDF saved on another day or another browser has another SHA-256 and other page breaks:
// the script then refuses it rather than crop the wrong region.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), {spawnSync} = require('node:child_process');
const OUT = path.resolve(__dirname, '../evidence/reference');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const norm = t => t.replace(/\s+/g, ' ').trim();
const DPI = 200, QUALITY = 80;

const ARTICLES = [
  {id: 'taxdome-client-requests', workflow: 'W1', file: 'taxdome-client-requests.jpg',
    pdf_sha256: 'bfbffe323a106bf380d281c158e30f49d3c6c8a2b2b598f8a00429c7b1087392', pdf_pages: 5,
    page: 3, crop: {x: 250, y: 137, width: 1254, height: 342},
    figure: 'the first figure on page 3, under "Customize the size of each column" in "Customize requests list"',
    shows: 'A client account\'s Requests tab in the firm\'s web app (account "Al Pacino"): Active and Archived views, a "New client request" button, and the request table with the columns Name, Jobs, Last updated, Sign-in, Progress and Status, a "Copy request link" action and a row menu; two requests, both Completed (1/1 and 1/2). The round pointer mark on "Last updated" is part of the article\'s image.',
    quotes: ['The circle displayed to the right of the Requests tab shows the number of requests with In progress and Pending statuses for an account.', 'Answered questions/Total number of questions', 'Completed if a client submitted their responses']},
  {id: 'taxdome-upload-documents', workflow: 'W2', file: 'taxdome-upload-documents.jpg',
    pdf_sha256: '90b036c00ee684a1d9b81609661a437ecddc5c573754895b286be3120cc1cf61', pdf_pages: 11,
    page: 2, crop: {x: 197, y: 1053, width: 1305, height: 518},
    figure: 'the figure on page 2, after step 4 of "How to upload documents" (web app)',
    shows: 'The web app\'s upload dialog "Upload 1 Document": the destination folder 2021, the file "Payroll Timesheet- Dec 22.xlsx" at 65% with a progress bar, the X that cancels the upload (outlined in red by the article) and Back.',
    quotes: ['To cancel uploading while it is in progress, click X.', 'The maximum upload size of a single document is 200 Mb.', 'Uploaded images are automatically converted to PDF', 'Clients can access documents you upload to folders with the Client can view permissions.']},
  {id: 'taxdome-client-chat', workflow: 'W3', file: 'taxdome-client-chat.jpg',
    pdf_sha256: '68e5a0104dceb7f1dbf91a13e97e46697979b0f9ca900fa4d57ea628b6532ad8', pdf_pages: 30,
    page: 19, crop: {x: 197, y: 350, width: 1305, height: 770},
    figure: 'the figure on page 19, at the end of "Track message statuses"',
    shows: 'The firm\'s chat view: the thread list (thread title, account, last message, read checkmarks, task counts) and the open thread "Starting your tax return" with the account The Shield: two firm messages with green read checkmarks, the client contact Roman Reigns replying "Noted", and the editor with Attach, formatting, Shortcode and the "Internal message (visible only for your team)" switch. The red letters a, b and c are the article\'s labels for account name, contact name and thread title.',
    quotes: ['Gray or green checkmarks appear next to each message you or any of the team members sent.', 'Clients cannot see whether you have read their messages.', 'visible only to team members and hidden from clients', 'is shown as the author of the message', 'Your clients will see the request in their To-do list and in the Requests section.']}
];

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, {maxBuffer: 64 << 20, ...opts});
  if (r.status !== 0) throw Error(`${cmd} ${args.join(' ')}: ${(r.stderr || '').toString().trim() || 'exit ' + r.status}`);
  return r.stdout;
}
const info = pdf => Object.fromEntries(run('pdfinfo', [pdf], {encoding: 'utf8'}).split('\n').map(l => l.match(/^([^:]+):\s*(.*)$/)).filter(Boolean).map(m => [m[1], m[2].trim()]));

function main(files) {
  if (!files.length) throw Error('usage: node scripts/reference-documentation.cjs <article.pdf> [...]');
  const poppler = ((spawnSync('pdftoppm', ['-v'], {encoding: 'utf8'}).stderr || '').match(/version ([\d.]+)/) || [])[1] || 'unknown';
  const capture = JSON.parse(fs.readFileSync(path.join(OUT, 'capture.json'), 'utf8'));
  const kept = new Map(((capture.documentation || {}).articles || []).map(a => [a.id, a]));
  for (const file of files) {
    const digest = sha(fs.readFileSync(file));
    const spec = ARTICLES.find(a => a.pdf_sha256 === digest);
    if (!spec) throw Error(`${file}: SHA-256 ${digest} is not one of the recorded article PDFs`);
    const meta = info(file);
    if (Number(meta.Pages) !== spec.pdf_pages) throw Error(`${file}: ${meta.Pages} pages, expected ${spec.pdf_pages}`);
    const text = run('pdftotext', ['-enc', 'UTF-8', file, '-'], {encoding: 'utf8'});
    const breadcrumb = norm(text.split('\n').find(l => l.trim()) || '');
    const flat = norm(text);
    const outFile = path.join(OUT, spec.file), stem = outFile.replace(/\.jpg$/, '');
    const {x, y, width, height} = spec.crop;
    run('pdftoppm', ['-r', String(DPI), '-f', String(spec.page), '-l', String(spec.page), '-x', String(x), '-y', String(y), '-W', String(width), '-H', String(height),
      '-jpeg', '-jpegopt', `quality=${QUALITY}`, '-singlefile', file, stem]);
    const jpg = fs.readFileSync(outFile);
    kept.set(spec.id, {
      id: spec.id, workflow: spec.workflow, product: 'TaxDome',
      article_title: meta.Title.replace(/ - TaxDome Help Center$/, ''), pdf_title: meta.Title, breadcrumb,
      source: 'TaxDome Help Center (help.taxdome.com), public article; the PDF does not print the article URL, so the article is cited by its title and breadcrumb',
      pdf: {sha256: digest, pages: Number(meta.Pages), page_size: meta['Page size'], creator: meta.Creator, producer: meta.Producer, created: meta.CreationDate},
      figure: spec.figure, page: spec.page, dpi: DPI, crop_px: spec.crop, jpeg_quality: QUALITY,
      screenshot: 'reference/' + spec.file, sha256: sha(jpg), bytes: jpg.length, width, height,
      shows: spec.shows, quotes: spec.quotes.map(q => ({text: q, found: flat.includes(norm(q))}))
    });
  }
  capture.documentation = {
    captured_on: '2026-11-28',
    captured_by: 'Captured by the contributor from public help pages on 2026-11-28 with an ordinary browser, saved as PDF (Chrome 157, Skia/PDF m157, US Letter).',
    method: `Each screenshot is one product image from the article, cropped with poppler pdftoppm ${poppler}: page rendered at ${DPI} dpi, the recorded pixel box written as JPEG quality ${QUALITY}. scripts/reference-documentation.cjs repeats it from the same PDFs (recognised by SHA-256). The PDFs are not in the repository.`,
    rights: 'The TaxDome screenshots are TaxDome\'s property, taken from its public Help Center; they are not covered by this package\'s MIT license and are included for comparison only.',
    articles: ARTICLES.map(a => kept.get(a.id)).filter(Boolean)
  };
  fs.writeFileSync(path.join(OUT, 'capture.json'), JSON.stringify(capture, null, 2) + '\n');
  return capture.documentation;
}
if (require.main === module) {
  try {
    const d = main(process.argv.slice(2));
    for (const a of d.articles) console.log(`${a.id}: page ${a.page}, box ${a.crop_px.x},${a.crop_px.y} ${a.width}x${a.height} at ${a.dpi} dpi -> ${a.screenshot} (${a.bytes} bytes); quotes found: ${a.quotes.filter(q => q.found).length}/${a.quotes.length}`);
  } catch (e) { console.error(e.message); process.exit(1); }
}
module.exports = {main, ARTICLES};
