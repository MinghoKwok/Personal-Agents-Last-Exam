'use strict';
// Builds evidence/reference/references.json: the GUI reference comparison the approved plan describes (PR #222,
// section 4, "Reference comparison plan"; docs/submission-evidence.md section 1). For each GUI workflow it pairs
// the references from evidence/reference/capture.json with the matching implemented screenshots and the
// intentional differences, and lists every host that kept a reference out of reach. Two kinds of reference:
//   - primary: TaxDome Help Center screenshots (product documentation, as plan line 128 asks), which
//     scripts/reference-documentation.cjs cropped from the contributor's PDFs of the public articles;
//   - secondary: SmartVault marketing-page screenshots, which scripts/reference-capture.cjs took (kept).
// No network and no PDFs: the output depends only on capture.json, the images and this file, so it regenerates
// byte-identically. Run: node scripts/reference-manifest.cjs
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const OUT = path.resolve(__dirname, '../evidence/reference');
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

// What each host serves, for the blocked-host list.
const SERVES = {
  'challenges.cloudflare.com': 'the Cloudflare challenge that taxdome.com, help.taxdome.com, www.clio.com and help.clio.com put in front of every page; without it no TaxDome or Clio page can be read from this environment. The TaxDome references were therefore captured by the contributor in an ordinary browser; Clio has none',
  'help.smartvault.com': 'SmartVault\'s help center (support.smartvault.com redirects here), where the client-side request list and messages would be documented',
  'player.vimeo.com': 'the SmartVault product videos, including the client portal walkthrough on the document-requests and client-portal pages',
  'assets.calendly.com': 'a booking widget (not needed for the comparison)',
  'www.googletagmanager.com': 'analytics (not needed for the comparison)'
};

// The comparisons, in the plan's order. `primary` names a TaxDome article (capture.json `documentation.articles[].id`),
// `secondary` a SmartVault page (capture.json `pages[].id`). Each limit says what the image does not show.
const COMPARISONS = [
  {workflow: 'W1 Requested documents list', implemented: ['sequences/1-requests/01-case-list.jpg', 'sequences/1-requests/02-case.jpg'],
    primary: 'taxdome-client-requests', secondary: 'smartvault-client-home',
    primary_limit: {text: 'TaxDome documents the request list from the firm\'s side (a client account\'s Requests tab); the client sees requests elsewhere, as the chat article says:', quote: ['taxdome-client-chat', 4]},
    secondary_limit: 'A marketing page, not documentation; it shows the client home screen, not the request list behind "View & Respond to Requests" (that list is in help.smartvault.com and a player.vimeo.com video, both refused by the network proxy).',
    differences: 'TaxDome\'s list is the firm\'s table of questionnaire requests for one account: progress counts answered questions, the team sets one of four statuses (In progress, Pending, Completed, Archived), and each row has a sign-in setting, a linked job and a link to copy. Casefold is the client\'s view of one case: each requested document is an item with its current revision, due time, accepted types and revision history, and its status (open, received, accepted, needs replacement, waived, overdue) is derived from the records, never set by hand; the firm\'s changes arrive only as events. No jobs, copyable links, column settings, archive view or questionnaires (outside the approved scope). No branding or layout is copied.'},
  {workflow: 'W2 Upload page', implemented: ['sequences/2-submissions/01-choose.jpg', 'sequences/2-submissions/02-receipt.jpg'],
    primary: 'taxdome-upload-documents', secondary: 'smartvault-client-upload',
    primary_limit: {text: 'The article documents uploads by the firm (web, desktop and mobile apps). Its "Client view" section has two figures, but they are empty in the PDF (the images had not loaded when the page was saved), so the capture has no client-side upload screenshot. The section says, in text:', quote: ['taxdome-upload-documents', 3]},
    secondary_limit: 'An illustration on a marketing page (its image text says "Client uploading tax documents via SmartScan on mobile"), not a product screenshot; it is the only client-side upload reference.',
    differences: 'TaxDome\'s dialog uploads files into a folder the firm chooses, with a progress bar and a cancel X; it accepts folders and zip files, converts images to PDF and offers settings such as notifying the client, asking for approval or locking a document to an unpaid invoice. In Casefold the client chooses files and ticks the request items each file answers (one upload can answer several items); the page shows the SHA-256 computed in the browser before sending and the receipt shows the one Casefold computed; each item limits the accepted types, and superseded, withdrawn and archived files stay in the history. No folders, zip unpacking, conversion, scanning, approvals or invoices.'},
  {workflow: 'W3 Secure messages', implemented: ['sequences/3-reviews/08-notes.jpg'],
    primary: 'taxdome-client-chat', secondary: null,
    primary_limit: {text: 'The screenshot is the firm\'s chat view, not the client\'s: internal messages are "visible only to team members and hidden from clients", and read checkmarks are shown to the firm only:', quote: ['taxdome-client-chat', 1]},
    secondary_limit: null,
    differences: 'TaxDome\'s chats are threads with rich text, attachments, embedded videos, requests and tasks, team-only internal messages, read checkmarks, editing, pinning and scheduled sending. Casefold notes are plain text on the case, from both sides, in order; a note never changes an item\'s status; no attachments (files go through submissions), formatting, read receipts, editing, deleting or scheduling. A note sent from a stale page is refused with stale_version and kept in the box to send again.'}
];
// Views the plan expects no public page to show from the client's side: described from the public pages instead.
const DESCRIBED = [
  {workflow: 'W3 Item-level review decisions', implemented: 'sequences/3-reviews/02-needs-replacement.jpg', source: 'smartvault-document-requests', quote: 2,
    description: 'SmartVault describes review as a firm-side view: the firm "stay[s] on top of what\'s submitted and what\'s still needed" with client status dashboards and notifications. No public page shows the client a per-item decision. Casefold shows each item\'s latest decision with the reviewer\'s note, keeps earlier decisions marked "No longer applies" after an invalidating revision, and lets the client resubmit after needs replacement.'},
  {workflow: 'W4 Late-submission policies and cutoff', implemented: 'sequences/4-cutoff-reject/02-rejected.jpg', source: 'smartvault-client-upload', quote: 1,
    description: 'SmartVault describes deadlines only as reminders ("Automated Reminders follow up until clients submit"); no public page states a cutoff or what happens to a late file. Casefold makes the cutoff and the firm\'s policy (reject, archive only, accept for review) visible on the case, and the App decides each late submission.'},
  {workflow: 'W4 Access levels', implemented: 'sequences/4-access-closure/01-view.jpg', source: 'smartvault-document-requests', quote: 0,
    description: 'SmartVault describes access as a firm setting: role-based access controls that "control who can view, edit, or upload files", and links that expire and require authentication. No public page shows the client what their own access is. Casefold shows the bound actor\'s access to each case (upload, view only, no access) with a banner, removes the write controls under view and closed cases, and the App refuses the writes itself.'}
];

function main() {
  const capture = JSON.parse(fs.readFileSync(path.join(OUT, 'capture.json'), 'utf8'));
  const doc = capture.documentation;
  if (!doc) throw Error('capture.json has no documentation record (run scripts/reference-documentation.cjs)');
  const page = id => { const p = capture.pages.find(x => x.id === id); if (!p) throw Error('not captured: ' + id); return p; };
  const article = id => { const a = doc.articles.find(x => x.id === id); if (!a) throw Error('not cropped: ' + id); return a; };
  for (const p of [...capture.pages, ...doc.articles]) {
    if (p.quotes.some(q => !q.found)) throw Error(`${p.id}: a cited phrase was not in the source when captured`);
    if (p.screenshot && sha(path.join(OUT, '..', p.screenshot)) !== p.sha256) throw Error(`${p.screenshot}: differs from the capture record`);
  }
  const blocked = new Map();
  for (const p of capture.probes) if (/refused by the network proxy/.test(p.outcome)) blocked.set(p.host, 'refused by the network proxy');
  for (const p of capture.pages) for (const h of p.hosts_requested) if (/^failed/.test(h.result)) blocked.set(h.host, 'refused by the network proxy (requested by ' + p.url + ')');
  const challenged = capture.probes.filter(p => /challenge/.test(p.outcome)).map(p => p.host);
  const comparisons = COMPARISONS.map(c => {
    const a = article(c.primary), [qa, qi] = c.primary_limit.quote;
    const refs = [{role: 'primary', product: 'TaxDome', kind: 'product documentation (public Help Center article)',
      article_title: a.article_title, breadcrumb: a.breadcrumb, source: a.source, source_pdf_sha256: a.pdf.sha256, page: a.page, crop: `${a.crop_px.width}x${a.crop_px.height} at (${a.crop_px.x}, ${a.crop_px.y}), ${a.dpi} dpi`,
      screenshot: a.screenshot, sha256: a.sha256, size: `${a.width}x${a.height}`, shows: a.shows, quotes: a.quotes.map(q => q.text), captured_on: doc.captured_on, captured_by: doc.captured_by,
      limit: `${c.primary_limit.text} "${article(qa).quotes[qi].text}"`}];
    if (c.secondary) {
      const p = page(c.secondary);
      refs.push({role: 'secondary', product: 'SmartVault', kind: 'public marketing page', url: p.url, screenshot: p.screenshot, sha256: p.sha256, size: `${p.width}x${p.height}`,
        shows: p.shows, quotes: p.quotes.map(q => q.text), captured_on: capture.captured_on, captured_by: capture.method, limit: c.secondary_limit});
    }
    return {workflow: c.workflow, status: 'captured', references: refs, implemented: c.implemented, differences: c.differences};
  });
  const described = DESCRIBED.map(d => { const p = page(d.source); return {workflow: d.workflow, status: 'described', source_url: p.url, quote: p.quotes[d.quote].text, implemented: d.implemented, description: d.description}; });
  const out = {
    schema: 'casefold.reference.v3', captured_on: capture.captured_on, probed_on: capture.probed_on,
    sources: [
      {product: 'TaxDome', role: 'primary', kind: 'product documentation', captured_by: doc.captured_by, method: doc.method, rights: doc.rights},
      {product: 'SmartVault', role: 'secondary', kind: 'public marketing pages', captured_by: 'scripts/reference-capture.cjs', method: capture.method, rights: capture.rights}
    ],
    status: comparisons.every(c => c.status === 'captured') ? 'complete' : 'partial',
    statement: `Primary references: screenshots from three public TaxDome Help Center articles (product documentation, as plan line 128 asks), ${doc.captured_by.charAt(0).toLowerCase() + doc.captured_by.slice(1)} Each is one product image cropped from the PDF by scripts/reference-documentation.cjs, with the PDF's SHA-256, page and crop box recorded. Secondary references: SmartVault's public marketing pages, captured by script on ${capture.captured_on}. The plan names "TaxDome, Clio for Clients or SmartVault", so TaxDome and SmartVault meet it; Clio for Clients is not used: ${challenged.filter(h => /clio/.test(h)).join(' and ')} answer with a Cloudflare bot challenge (challenges.cloudflare.com, refused by the network proxy), which is not solved by script. No reference image is invented; where no public page shows a view from the client's side, it is described from the public text for the reviewer to accept, as the plan says.`,
    probes: capture.probes,
    blocked_hosts: [...blocked].map(([host, result]) => ({host, result, serves: SERVES[host] || null})).sort((a, b) => a.host.localeCompare(b.host)),
    comparisons, described
  };
  const text = JSON.stringify(out, null, 2) + '\n';
  if (/\u2014/.test(text)) throw Error('references.json contains an em dash');
  fs.writeFileSync(path.join(OUT, 'references.json'), text);
  return out;
}
if (require.main === module) { const r = main(); console.log(`Wrote evidence/reference/references.json: ${r.status}; ${r.comparisons.filter(c => c.status === 'captured').length} of ${r.comparisons.length} comparisons captured (TaxDome primary), ${r.described.length} described; blocked hosts: ${r.blocked_hosts.map(h => h.host).join(', ')}.`); }
module.exports = {main};
