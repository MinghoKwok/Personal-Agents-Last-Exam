'use strict';
// Captures the reference side of the GUI comparison (plan section 4, "Reference comparison plan";
// docs/submission-evidence.md section 1) from the products' public pages, and records what could not be read.
// It needs the network, so it is not part of `npm run evidence`; run it on purpose and commit what it writes:
//   node apps/casefold/scripts/reference-capture.cjs      (or `npm run evidence:reference` in apps/casefold)
//   node apps/casefold/scripts/reference-capture.cjs --probes-only   (probe the hosts again, keep the captures)
// Writes evidence/reference/capture.json and a few small JPEG screenshots of public pages, each with its URL, the
// capture date, the element captured and its SHA-256. scripts/reference-manifest.cjs then builds the comparison
// from that record without the network, so `npm run evidence` stays reproducible. The TaxDome help articles, which
// this script cannot read (Cloudflare challenge), are cropped from the contributor's PDFs by
// scripts/reference-documentation.cjs into the same record (`documentation`), which this script keeps.
//
// Rules this script keeps: public pages only, no sign-in; requests spaced by the site's robots.txt crawl delay;
// one small element screenshot per comparison; no bot challenge is solved and no blocked host is worked around:
// a host the proxy refuses, or a page that answers with a challenge, is recorded as such. The screenshots belong
// to their vendors (not covered by this package's MIT license) and are kept only as review evidence.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), {spawnSync} = require('node:child_process');
const OUT = path.resolve(__dirname, '../evidence/reference');
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const CRAWL_DELAY = 10000;   // www.smartvault.com/robots.txt: Crawl-delay: 10

// The products and hosts named in the plan.
const PRODUCTS = [
  {product: 'TaxDome client portal', plan_url: 'https://taxdome.com/client-portal', hosts: ['taxdome.com', 'help.taxdome.com']},
  {product: 'Clio for Clients', plan_url: 'https://www.clio.com/features/client-portal/', hosts: ['www.clio.com', 'help.clio.com']},
  {product: 'SmartVault', plan_url: 'https://www.smartvault.com/', hosts: ['www.smartvault.com', 'support.smartvault.com']}
];
// The public pages captured, with the element that shows the client-side view and short sentences from the page
// that the comparison cites (checked against the page text at capture time).
const PAGES = [
  {id: 'smartvault-client-home', url: 'https://www.smartvault.com/product/client-portal/', selector: '#experience .gut2026-media', file: 'smartvault-client-home.jpg',
    shows: 'The client portal home screen ("The Client Experience"): Home, Upload Documents, View Files and Folders and Doc Requests in the navigation; cards for a secure upload, all past documents, and "Document Requests Pending!" with "View & Respond to Requests"; callouts "Upload securely", "Find every file", "Respond to requests".',
    quotes: ['Upload documents, find past files, and answer your requests from one home screen, so your team spends less time on follow-ups.', 'Pending requests show up on the home screen, so clients know what is needed.']},
  {id: 'smartvault-client-upload', url: 'https://www.smartvault.com/product/smartrequest-ai/', selector: 'img[src*="srai-howitworks-g2"]', file: 'smartvault-client-upload.jpg',
    shows: 'Illustration of step 2, "Clients Confirm and Upload": a client questionnaire tab (Income) with the item "W-2 Income: Upload W-2s from your employer(s)", buttons "Take a Photo" and "Select a File", and the uploaded file marked "Uploaded".',
    quotes: ['Clients open a secure link, confirm pre-filled information, and answer only the questions that match their situation.', 'Automated Reminders follow up until clients submit, so your team stops chasing.']},
  {id: 'smartvault-document-requests', url: 'https://www.smartvault.com/product/document-collection-requests/', selector: null, file: null,
    shows: 'Text only; the page shows the client side only in a video (player.vimeo.com). Requests go out as checklists, clients upload through a link, the firm sees what is submitted and what is still needed, and access controls decide who can view, edit or upload.',
    quotes: ['Control who can view, edit, or upload files, whether they\u2019re clients, staff, or third parties.', 'Protect sensitive documents with links that expire, require authentication, and log every access.', 'Stay on top of what\u2019s submitted and what\u2019s still needed']}
];
const norm = t => t.replace(/\s+/g, ' ').trim();

// One HTTPS request, no redirects followed (a redirect to another host is probed as that host).
function curlProbe(host, url = `https://${host}/`) {
  const r = spawnSync('curl', ['-sS', '-o', '/dev/null', '-D', '-', '-w', '\n%{http_code} %{redirect_url}', '--max-time', '20', url], {encoding: 'utf8'});
  const lines = (r.stdout || '').trim().split('\n'), [code, redirect] = (lines.pop() || '').split(' ');
  const headers = lines.join('\n').toLowerCase();
  const status = Number(code) || null, error = status ? null : ((r.stderr || '').trim().split('\n').pop() || null);
  const outcome = !status ? (/connect tunnel failed, response 403/i.test(error || '') ? 'refused by the network proxy' : 'no answer')
    : /cf-mitigated: challenge/.test(headers) ? 'bot challenge (Cloudflare); not solved'
    : status >= 300 && status < 400 ? 'redirect' : status < 400 ? 'reachable' : 'refused by the site';
  return {host, url, http_status: status, redirect: redirect || null, outcome, error};
}

async function main() {
  let chromium;
  try { ({chromium} = require(require.resolve('playwright', {paths: [path.resolve(__dirname, '../../..')]}))); } catch { ({chromium} = require('playwright')); }
  fs.mkdirSync(OUT, {recursive: true});
  const probes = PRODUCTS.flatMap(p => p.hosts).map(h => curlProbe(h));
  // Follow-ups the probes point to: the host a redirect names and the challenge host a challenge page loads.
  for (let i = 0; i < probes.length && i < 20; i++) {
    const p = probes[i];
    if (!p.redirect) continue;
    // Only HTTPS goes through the proxy, so an http:// redirect is probed as https://.
    const next = new URL(p.redirect.replace(/^http:/, 'https:'));
    if (!probes.some(x => x.url === next.href)) probes.push({...curlProbe(next.host, next.href), via: p.url});
  }
  if (probes.some(p => /challenge/.test(p.outcome))) probes.push({...curlProbe('challenges.cloudflare.com'), via: 'the challenge pages above'});

  // --probes-only repeats the host probes and keeps the pages already captured.
  if (process.argv.includes('--probes-only')) {
    const kept = JSON.parse(fs.readFileSync(path.join(OUT, 'capture.json'), 'utf8'));
    const capture = {...kept, probed_on: new Date().toISOString().slice(0, 10), probes};
    fs.writeFileSync(path.join(OUT, 'capture.json'), JSON.stringify(capture, null, 2) + '\n');
    return capture;
  }
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy;
  const browser = await chromium.launch({headless: true, ...(proxy ? {proxy: {server: proxy}} : {})});
  const pages = [];
  try {
    const context = await browser.newContext({viewport: {width: 1280, height: 900}, deviceScaleFactor: 1, locale: 'en-US', reducedMotion: 'reduce'});
    for (const [n, spec] of PAGES.entries()) {
      if (n) await sleep(CRAWL_DELAY);
      const page = await context.newPage();
      const hosts = new Map();
      page.on('requestfinished', r => { const h = new URL(r.url()).host; if (!hosts.has(h)) hosts.set(h, 'loaded'); });
      page.on('requestfailed', r => { const h = new URL(r.url()).host; if (hosts.get(h) !== 'loaded') hosts.set(h, 'failed: ' + (r.failure()?.errorText || 'unknown')); });
      const res = await page.goto(spec.url, {waitUntil: 'load', timeout: 60000});
      await page.waitForTimeout(3000);
      const text = norm(await page.locator('body').innerText());
      const entry = {id: spec.id, url: spec.url, http_status: res.status(), last_modified: res.headers()['last-modified'] || null, title: await page.title(), shows: spec.shows,
        quotes: spec.quotes.map(q => ({text: q, found: text.includes(norm(q))})), element: spec.selector, screenshot: null, sha256: null, width: null, height: null};
      if (spec.selector) {
        const target = page.locator(spec.selector).first();
        await target.scrollIntoViewIfNeeded(); await page.waitForTimeout(1500);
        const buf = await target.screenshot({type: 'jpeg', quality: 70, animations: 'disabled'});
        fs.writeFileSync(path.join(OUT, spec.file), buf);
        const box = await target.boundingBox();
        Object.assign(entry, {screenshot: 'reference/' + spec.file, sha256: sha(buf), width: Math.round(box.width), height: Math.round(box.height)});
      }
      entry.hosts_requested = [...hosts].map(([host, result]) => ({host, result})).sort((a, b) => a.host.localeCompare(b.host));
      pages.push(entry);
      await page.close();
    }
  } finally { await browser.close(); }

  let previous = {};
  try { previous = JSON.parse(fs.readFileSync(path.join(OUT, 'capture.json'), 'utf8')); } catch {}
  const capture = {
    schema: 'casefold.reference-capture.v1',
    captured_on: new Date().toISOString().slice(0, 10), probed_on: new Date().toISOString().slice(0, 10),
    method: 'Playwright Chromium (headless) through the environment\'s HTTPS proxy, viewport 1280x900 at scale 1; element screenshots as JPEG quality 70; requests spaced 10 s apart (robots.txt crawl delay). Host probes with curl.',
    rights: 'The screenshots are of the vendors\' public marketing pages and belong to the vendors; they are not covered by this package\'s MIT license and are kept only as review evidence for a workflow comparison.',
    probes, pages,
    // The TaxDome help articles, cropped from PDFs by scripts/reference-documentation.cjs; kept as recorded.
    ...(previous.documentation ? {documentation: previous.documentation} : {})
  };
  fs.writeFileSync(path.join(OUT, 'capture.json'), JSON.stringify(capture, null, 2) + '\n');
  return capture;
}
if (require.main === module) main().then(c => { for (const p of c.probes) console.log(`${p.host}: ${p.outcome}${p.http_status ? ' (' + p.http_status + ')' : ''}`); for (const p of c.pages) console.log(`${p.id}: ${p.http_status} ${p.screenshot || 'text only'}`); })
  .catch(e => { console.error(e); process.exit(1); });
module.exports = {main};
