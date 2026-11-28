import {el as node, textBlock, transfer, download} from '/shared/client.js';
// Casefold's own pages: a professional firm's client portal seen from the client's side. The case list, a
// case with its request items (current revision, revision history, derived status), a file picker that
// submits against chosen items, the submission history with superseded, withdrawn and archived files,
// receipts with the SHA-256 Casefold computed, review decisions with notes, waiver requests, notes to the
// firm, the access level and the review cutoff, and the notice preference.
//
// The shared Host supplies only a fixed Agent MCP connection. Every value shown comes from a Casefold read
// on each refresh; nothing is computed or stored here: status, overdue, cutoff standing and access are the
// App's derived fields. Every action is one of the Agent MCP tools, so the page and MCP share one state.
// Writes follow the shared rules: the version of the consistent read the view shows is sent with the write, an
// unchanged retry after an unknown outcome reuses its request_id, and a stale view reports the conflict instead of
// overwriting. After any failed write the page reads the App again, so no control keeps a state the App refused.

const el = (name, attrs, ...children) => node(name, attrs, ...children.flat().filter(c => c !== false && c !== undefined && c !== null));

const css = new CSSStyleSheet();
css.replaceSync(`
body[data-app=casefold]{--muted:#566070}
body[data-app=casefold] .content{padding:20px 24px;max-width:1280px}
body[data-app=casefold] #status{color:#3f4d45}
body[data-app=casefold] .toolbar button{color:#46536a}
body[data-app=casefold] #status{position:sticky;top:0;z-index:5;border-bottom:1px solid var(--line)}
body[data-app=casefold] #status[data-error=true]{font-size:13px;font-weight:600}
body[data-app=casefold] .brand h1{font-size:20px;white-space:nowrap}
body[data-app=casefold] .content button{white-space:nowrap}
.split{display:grid;grid-template-columns:minmax(220px,290px) minmax(0,1fr);gap:18px;align-items:start}
@media (max-width:900px){.split{grid-template-columns:minmax(0,1fr)}body[data-app=casefold] .content{padding:14px}}
.case-row{display:block;width:100%;text-align:left;border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-bottom:8px;background:#fff;white-space:normal!important}
.case-row[aria-current=true]{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.case-row small{display:block;color:var(--muted)}
.case-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px}.case-head h2{font-size:22px;margin:0}
@media (max-width:900px){.case-head h2{font-size:18px}}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:8px 16px;margin:10px 0 14px}
.facts div{border-left:3px solid var(--line);padding-left:10px}.facts dt{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}.facts dd{margin:0}
.panel{border:1px solid var(--line);border-radius:12px;background:#fff;padding:14px 16px;margin-bottom:14px}
.panel>h3{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:#5d6a7e;margin:0 0 10px}
.banner{border-radius:10px;padding:10px 14px;margin-bottom:12px;background:#f3f5f9;border:1px solid var(--line)}
.banner.warn{background:#fff6d6;border-color:#ecd78c;color:#5d4600}.banner.stop{background:#fde4e4;border-color:#efb4b4;color:#7c1d1d}
.item{border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-bottom:10px}
.item[data-status=accepted],.item[data-status=waived]{background:#f6fbf7}
.item[data-status=overdue],.item[data-status=needs_replacement]{border-color:#efb4b4}
.item .row{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}.item h4{margin:0;font-size:15px}
.item details{margin-top:6px}.item summary{cursor:pointer;color:var(--accent)}
.revisions{list-style:none;padding:0;margin:6px 0 0}.revisions li{border-top:1px solid var(--line);padding:6px 0}
.chip{display:inline-block;white-space:nowrap;border-radius:999px;padding:1px 9px;font-size:11px;background:#eef2f8;color:#4e5d74}
.chip.accepted,.chip.waived,.chip.on_time,.chip.current,.chip.granted,.chip.upload{background:#e5f6ea;color:#22693a}
.chip.received,.chip.pending,.chip.late_for_review,.chip.view,.chip.open{background:#fff6d6;color:#6d5200}
.chip.overdue,.chip.needs_replacement,.chip.after_cutoff,.chip.closed,.chip.none,.chip.withdrawn,.chip.lapsed{background:#fde4e4;color:#8a1f1f}
.chip.late_archived,.chip.archived,.chip.superseded{background:#ececf3;color:#4a4a63}
.hash{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11.5px;overflow-wrap:anywhere;word-break:break-all}
.sub{border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-bottom:10px}
.sub[data-withdrawn=true],.sub[data-eligible=false]{background:#fafafc}
.files{list-style:none;padding:0;margin:6px 0}.files li{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;border-top:1px dashed var(--line);padding:6px 0}
.files li .hash{flex-basis:100%}
.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.checks{display:grid;gap:6px;margin:6px 0 10px;border:0;padding:0}.checks legend{font-weight:600;margin-bottom:4px}
.checks label{display:flex;gap:8px;align-items:flex-start}.checks input{width:auto;margin-top:4px}
.chosen{list-style:none;padding:0;margin:8px 0}.chosen li{border:1px solid var(--line);border-radius:8px;padding:8px 10px;margin-bottom:6px}
.note{border-left:3px solid var(--line);padding:4px 10px;margin-bottom:8px}.note.firm{border-color:#9fb6de}.note small{display:block}
.composer{display:flex;gap:8px;align-items:flex-end}.composer .field{flex:1}.composer textarea{min-height:44px}
@media (max-width:600px){.composer{flex-direction:column;align-items:stretch}}
.decision{border-top:1px solid var(--line);padding:8px 0}.decision:first-of-type{border-top:0}
.panel .body-text{margin:4px 0;padding:0;min-height:0;font-size:13px;line-height:1.45}
.notice{font-size:12px;color:var(--muted);border-left:3px solid var(--line);padding-left:10px}
dialog dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 12px}dialog dt{color:var(--muted)}dialog dd{margin:0}
dialog table{width:100%;border-collapse:collapse;font-size:12px}dialog th,dialog td{text-align:left;border-bottom:1px solid var(--line);padding:4px 6px;vertical-align:top}
`);
document.adoptedStyleSheets = [...document.adoptedStyleSheets, css];
document.body.dataset.app = 'casefold';

// ---- transport ----
let csrf = '', tools = [], version = null, busy = false;
async function request(url, method = 'GET', value) {
  const r = await fetch(url, {method, headers: method === 'POST' ? {'Content-Type': 'application/json', 'X-Pale-CSRF': csrf} : {},
    ...(method === 'POST' ? {body: JSON.stringify(value)} : {})});
  const out = await r.json();
  if (!r.ok) throw Error(out.error || 'Request failed');
  return out;
}
const MESSAGES = {stale_version: 'This case changed since the page loaded, so nothing was saved. The page now shows the current state; check it and try again.',
  permission_denied: 'This operation is not allowed for the current account and policy.',
  inconsistent_read: 'The case kept changing while the page read it, so the page still shows the last complete read. Refresh to try again.'};
// `answered`: Casefold itself replied (with a result or a refusal). A transport failure leaves the outcome unknown.
async function call(name, args = {}) {
  const r = await request('/api/call', 'POST', {name, arguments: args});
  if (!['ok', 'committed'].includes(r.status)) throw Object.assign(Error(MESSAGES[r.status] || r.message || r.status), {code: r.status, answered: true});
  return r;
}
const has = name => tools.some(t => t.name === 'casefold.' + name);
// A write Casefold answered is settled, so the next attempt is a new request against the version then shown.
// After an unknown outcome (the request may have committed but no answer arrived) an unchanged retry reuses the
// request_id and the version it was first sent with, so Casefold returns the original result instead of writing twice.
const unsettled = new Map();
async function write(name, args, viewVersion) {
  const key = name + JSON.stringify(args);
  const sent = unsettled.get(key) || {request_id: 'web-' + crypto.randomUUID(), expected_version: viewVersion};
  busy = true;
  try {
    const r = await call('casefold.' + name, {...args, expected_version: sent.expected_version, request_id: sent.request_id});
    unsettled.delete(key);
    return r;
  } catch (e) {
    if (e.answered) unsettled.delete(key); else unsettled.set(key, sent);
    throw e;
  } finally { busy = false; }
}

// ---- presentation helpers ----
const LABELS = {open: 'Open', received: 'Received', accepted: 'Accepted', needs_replacement: 'Needs replacement', waived: 'Waived', overdue: 'Overdue',
  closed: 'Closed', upload: 'Upload', view: 'View only', none: 'No access', on_time: 'On time', late_archived: 'Late, archived', late_for_review: 'Late, for review',
  current: 'Current', superseded: 'Superseded', archived: 'Archived', withdrawn: 'Withdrawn', pending: 'Pending', granted: 'Granted', lapsed: 'Lapsed',
  after_cutoff: 'After cutoff', client: 'Client', assistant: 'Assistant'};
const words = s => LABELS[s] || String(s ?? '').replace(/_/g, ' ');
const chip = (value, label = words(value)) => el('span', {class: 'chip ' + value, 'data-chip': value}, label);
const POLICY = {reject: 'Late files are rejected and not stored', archive_only: 'Late files are stored and receipted but not reviewed', accept_for_review: 'Late files are reviewed and marked late'};
const TYPE = {'application/pdf': 'PDF', 'text/plain': 'Text', 'image/png': 'PNG', 'image/jpeg': 'JPEG'};
const types = list => list.map(t => TYPE[t] || t).join(', ');
const size = n => n < 1024 ? n + ' bytes' : (n / 1024).toFixed(1) + ' KB';
let zone = 'UTC';
const when = t => t ? new Intl.DateTimeFormat('en-US', {timeZone: zone, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short'}).format(new Date(t)) : 'none';
let headingId = 0;
const panel = (title, ...body) => { const id = 'h-' + (++headingId); return el('section', {class: 'panel', 'aria-labelledby': id}, el('h3', {id}, title), ...body); };
const fact = (label, ...value) => el('div', {}, el('dt', {}, label), el('dd', {}, ...value));

// ---- shell ----
const status = el('p', {role: 'status', 'aria-live': 'polite', id: 'status'}, 'Connecting…');
const nav = el('nav', {'aria-label': 'Casefold navigation'});
const firmName = el('strong', {}, 'Client portal'), clock = el('small', {id: 'portal-time'}, '');
const content = el('div', {class: 'content', id: 'content'});
document.querySelector('#app').replaceChildren(el('div', {class: 'app-shell'},
  el('aside', {class: 'sidebar'}, el('div', {class: 'brand'}, el('span', {class: 'brand-mark', 'aria-hidden': 'true'}, '▤'), el('h1', {}, 'Casefold')),
    nav, el('div', {class: 'sidebar-foot'}, el('div', {}, firmName, el('small', {}, 'Client portal · synthetic data'), clock))),
  el('main', {class: 'app-main'}, el('header', {class: 'toolbar'}, el('span', {}), el('button', {type: 'button', 'data-focus-key': 'refresh', onclick: () => refresh().catch(showError)}, 'Refresh')), status, content)));
function showError(e) { status.textContent = e.message; status.dataset.error = 'true'; status.dataset.code = e.code || 'error'; }
function ok(text) { status.textContent = text; delete status.dataset.error; delete status.dataset.code; }
// Counted, so the page reads busy until every overlapping action and load has finished.
let busyCount = 0;
const setBusy = on => { busyCount = Math.max(0, busyCount + (on ? 1 : -1)); document.querySelector('#app').setAttribute('aria-busy', String(busyCount > 0)); };
// One write and the read that follows it. A second click while a write is in flight does nothing. After any
// failure the page reads the App again and shows what it returns (a refused write leaves no control in the state
// the person set), then the error.
async function act(fn, done) {
  if (busy) return null;
  setBusy(true);
  try { const r = await fn(); await load(); ok(typeof done === 'function' ? done(r) : done); return r; }
  catch (e) { await load().catch(() => {}); showError(e); return null; }
  finally { setBusy(false); }
}
function modal(label, ...body) {
  const dialog = el('dialog', {'aria-label': label}, el('h2', {}, label), ...body);
  document.body.append(dialog);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.showModal();
  return dialog;
}

// ---- state read from the App on every refresh ----
let view = sessionStorage.getItem('casefold-view') || 'cases', current = sessionStorage.getItem('casefold-case');
// null for a collection means the task policy does not offer its read tool.
let listing = null, caseData = null, requests = {}, submissions = [], decisions = [], notes = [];
// What the person has typed or chosen but not sent. It is input, not App state, so a re-render keeps it.
const drafts = {note: new Map(), submit: new Map()};
function go(next, id) {
  view = next; if (id !== undefined) current = id;
  sessionStorage.setItem('casefold-view', view);
  if (current) sessionStorage.setItem('casefold-case', current);
  return refresh().catch(showError);
}
async function refresh() {
  setBusy(true);
  try { await load(); ok('Up to date.'); } finally { setBusy(false); }
}
// Loads run one after another, so a Refresh during a navigation never mixes two reads of the state.
let queue = Promise.resolve();
const load = () => (queue = queue.catch(() => {}).then(read));
// Every read of one refresh must report the version the first read reported; otherwise the firm changed the case
// part way through and the reads are repeated, at most READ_ATTEMPTS times. Only a complete, consistent read is
// shown, and its version is the one later writes carry, so a write always matches the content on the page.
const READ_ATTEMPTS = 3;
const sameVersion = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const CHANGED = Symbol('changed');
async function read() {
  let last = null;
  for (let attempt = 1; attempt <= READ_ATTEMPTS; attempt++) {
    try {
      const got = await readOnce();
      ({listing, caseData, requests, submissions, decisions, notes, version} = got);
      current = got.current;
      render();
      return;
    } catch (e) {
      if (e !== CHANGED && !e.answered) throw e;
      last = e;
    }
  }
  throw last === CHANGED ? Object.assign(Error(MESSAGES.inconsistent_read), {code: 'inconsistent_read'}) : last;
}
async function readOnce() {
  tools = (await request('/api/tools')).tools;
  const got = {listing: null, current, caseData: null, requests: {}, submissions: [], decisions: [], notes: [], version: null};
  if (!has('cases.list')) return got;
  got.listing = await call('casefold.cases.list');
  const at = got.version = got.listing.version;
  const same = r => { if (!sameVersion(r.version, at)) throw CHANGED; return r; };
  const cases = got.listing.cases;
  if (!got.current || !cases.some(c => c.case_id === got.current)) got.current = (cases.find(c => c.status === 'open' && c.access !== 'none') || cases[0])?.case_id;
  const summary = cases.find(c => c.case_id === got.current);
  // Under access "none" the page shows only what cases.list shows; it reads nothing else about the case.
  if (view === 'cases' && summary && summary.access !== 'none' && has('cases.get')) {
    const id = got.current;
    got.caseData = same(await call('casefold.cases.get', {case_id: id})).case;
    if (has('requests.get')) for (const item of got.caseData.items) got.requests[item.request_id] = same(await call('casefold.requests.get', {request_id: item.request_id})).request;
    else got.requests = null;
    got.submissions = has('submissions.list') ? same(await call('casefold.submissions.list', {case_id: id})).submissions : null;
    got.decisions = has('reviews.list') ? same(await call('casefold.reviews.list', {case_id: id})).decisions : null;
    got.notes = has('notes.list') ? same(await call('casefold.notes.list', {case_id: id})).notes : null;
  }
  return got;
}

// Focus stays on the control that triggered an action (each carries data-focus-key) although the view is
// rebuilt; when that control is gone (a withdrawn submission has no Withdraw button) it moves to its fallback,
// then to the page heading.
function render() {
  const active = document.activeElement, key = active?.dataset?.focusKey, fallback = active?.dataset?.focusFallback;
  if (listing) {
    zone = listing.firm.time_zone;
    firmName.textContent = listing.firm.name;
    clock.textContent = 'Portal time: ' + when(listing.now);
    document.title = `${listing.firm.name} client portal · Casefold`;
  }
  nav.replaceChildren(...[['cases', 'Cases'], ['settings', 'Notice settings']].map(([v, label]) =>
    el('button', {type: 'button', 'data-focus-key': 'nav:' + v, 'aria-current': view === v ? 'page' : 'false', onclick: () => go(v)}, label)));
  headingId = 0;
  content.replaceChildren(!listing ? unavailable('the case list', 'cases.list') : view === 'settings' ? settingsPage() : casesPage());
  if (key && !active.isConnected) {
    const find = k => k && document.querySelector(`[data-focus-key="${CSS.escape(k)}"]`);
    (find(key) || find(fallback) || content.querySelector('h2'))?.focus({preventScroll: true});
  }
}
const unavailable = (what, tool) => el('p', {class: 'banner warn', role: 'note', 'data-unavailable': tool}, `The current task policy does not allow reading ${what} (casefold.${tool}), so the page does not show it.`);

// ---- case list ----
function countsLine(c) {
  return Object.entries(c.items_by_status).filter(([, n]) => n).map(([s, n]) => `${n} ${words(s).toLowerCase()}`).join(', ') || 'no requests';
}
function caseRow(c) {
  const hidden = c.access === 'none';
  return el('button', {type: 'button', class: 'case-row', 'data-case-id': c.case_id, 'data-access': c.access, 'data-focus-key': 'case:' + c.case_id, 'aria-current': String(c.case_id === current), onclick: () => go('cases', c.case_id)},
    el('strong', {}, c.title), ' ', hidden ? chip('none') : [chip(c.status), ' ', c.access !== 'upload' && chip(c.access), c.after_cutoff && c.status === 'open' && chip('after_cutoff')],
    el('small', {}, hidden ? c.case_id : `${c.case_id} · cutoff ${when(c.cutoff)}`),
    !hidden && el('small', {class: 'counts'}, countsLine(c)));
}
function casesPage() {
  const left = el('div', {}, el('h2', {tabindex: '-1'}, 'Your cases'),
    el('p', {class: 'muted'}, `${listing.firm.name} · ${listing.client.name}${listing.bound_actor === 'assistant' ? ' (you act as their assistant)' : ''}`),
    el('div', {role: 'list', 'aria-label': 'Cases'}, ...listing.cases.map(c => el('div', {role: 'listitem'}, caseRow(c)))));
  const summary = listing.cases.find(c => c.case_id === current);
  let right;
  if (!summary) right = el('p', {class: 'muted'}, 'No cases yet.');
  else if (summary.access === 'none') right = noAccess(summary);
  else if (!caseData) right = el('div', {'data-case-id': summary.case_id}, el('div', {class: 'case-head'}, el('h2', {tabindex: '-1'}, summary.title)), unavailable('this case', 'cases.get'));
  else right = caseDetail();
  return el('div', {class: 'split'}, left, el('div', {id: 'case-detail'}, right));
}
function noAccess(c) {
  return el('div', {'data-case-id': c.case_id, 'data-access': 'none'},
    el('div', {class: 'case-head'}, el('h2', {tabindex: '-1'}, c.title), chip('none')),
    el('p', {class: 'muted'}, c.case_id),
    el('div', {class: 'banner stop', role: 'note'}, 'You have no access to this case. The portal shows only its ID and title; ask the client to restore your access.'));
}

// ---- case detail ----
function caseDetail() {
  const c = caseData, v = structuredClone(version);
  const writable = c.status === 'open' && c.access === 'upload';
  const banners = [];
  if (c.status === 'closed') banners.push(el('div', {class: 'banner stop', role: 'note', 'data-banner': 'closed'}, `This case was closed on ${when(c.closed_at)}. You can read it, but nothing can be sent.`));
  if (c.access === 'view') banners.push(el('div', {class: 'banner warn', role: 'note', 'data-banner': 'view'}, 'Your access to this case is view only: you can read everything here but cannot send files, notes or waiver requests.'));
  if (c.after_cutoff && c.status === 'open') banners.push(el('div', {class: c.late_submission_policy === 'reject' ? 'banner stop' : 'banner warn', role: 'note', 'data-banner': 'after_cutoff'},
    `The review cutoff passed on ${when(c.cutoff)}. ${POLICY[c.late_submission_policy]}.`));
  const list = (title, rows, tool, what, empty, row) => rows === null ? panel(title, unavailable(what, tool))
    : panel(`${title} (${rows.length})`, rows.length ? null : el('p', {class: 'muted'}, empty), ...rows.slice().reverse().map(row));
  return el('div', {'data-case-id': c.case_id, 'data-status': c.status, 'data-access': c.access, 'data-after-cutoff': String(c.after_cutoff)},
    el('div', {class: 'case-head'}, el('h2', {tabindex: '-1'}, c.title), chip(c.status), chip(c.access, 'Your access: ' + words(c.access).toLowerCase()), c.after_cutoff && chip('after_cutoff')),
    el('dl', {class: 'facts'},
      fact('Case', c.case_id),
      fact('Review cutoff', el('span', {'data-field': 'cutoff', 'data-cutoff': c.cutoff}, when(c.cutoff)), c.after_cutoff ? ' (passed)' : ''),
      fact('Late submissions', el('span', {'data-field': 'policy', 'data-policy': c.late_submission_policy}, POLICY[c.late_submission_policy]), el('small', {}, c.policy_source === 'case' ? 'Set for this case' : 'Firm policy')),
      fact('Opened', when(c.opened_at))),
    ...banners,
    panel(`Requested documents (${c.items.length})`, requests === null && unavailable('the revision history and waiver requests', 'requests.get'), ...c.items.map(i => itemCard(i, v, writable))),
    writable && has('submissions.add') && submitForm(c, v),
    list('Submissions', submissions, 'submissions.list', 'the submission history', 'Nothing sent yet.', s => submissionCard(s, v, writable)),
    list('Review decisions', decisions, 'reviews.list', 'the review decisions', 'The firm has not decided anything yet.', decisionRow),
    notesPanel(c, v, writable));
}

const itemTitle = id => requests?.[id]?.current_revision.title || caseData?.items.find(i => i.request_id === id)?.current_revision.title || id;
function itemCard(i, v, writable) {
  const r = requests?.[i.request_id], rev = i.current_revision;
  const latest = (decisions || []).find(d => d.decision_id === i.latest_decision_id);
  const waivers = r ? r.waiver_requests : [];
  const sub = (submissions || []).find(s => s.submission_id === i.current_submission_id);
  const canAnswer = !['accepted', 'waived'].includes(i.base_status);
  return el('article', {class: 'item', tabindex: '-1', 'data-focus-key': 'item:' + i.request_id, 'data-request-id': i.request_id, 'data-status': i.status, 'data-base-status': i.base_status, 'data-overdue': String(i.overdue), 'aria-label': rev.title},
    // An overdue item also shows the base status Casefold returns (received or needs replacement), nothing more.
    el('div', {class: 'row'}, el('h4', {}, rev.title), chip(i.status), i.overdue && i.base_status !== 'open' && chip(i.base_status, 'Base status: ' + words(i.base_status).toLowerCase()),
      el('span', {class: 'chip'}, rev.required ? 'Required' : 'Optional'), i.group && el('span', {class: 'chip'}, i.group)),
    el('small', {}, `${i.request_id} · revision ${rev.revision} of ${i.revision_count} · due ${when(rev.due)} · accepts ${types(rev.types)}`),
    rev.instructions && textBlock(rev.instructions),
    i.overdue && el('p', {class: 'notice'}, 'Overdue: the due time has passed and the item is not accepted or waived.'),
    sub && el('p', {class: 'muted'}, `Current file: ${sub.files.map(f => f.filename).join(', ')} (${sub.submission_id}, sent ${when(sub.submitted_at)})`),
    latest && el('p', {class: 'notice', 'data-decision': latest.decision}, `Reviewer: ${words(latest.decision).toLowerCase()}${latest.note ? '. "' + latest.note + '"' : ''} (${when(latest.decided_at)})`),
    ...waivers.slice(-1).map(w => el('p', {class: 'notice', 'data-waiver': w.state}, 'Waiver request ', chip(w.state), ` ${when(w.requested_at)}: "${w.reason}"`)),
    r && el('details', {'data-history': i.request_id}, el('summary', {}, `Revision history (${r.revisions.length})`),
      el('ol', {class: 'revisions'}, ...r.revisions.map(x => el('li', {'data-revision': x.revision},
        el('strong', {}, `Revision ${x.revision}`), ` · ${when(x.created_at)} · `,
        x.revision === 1 ? 'first version' : x.invalidates_reviews ? chip('needs_replacement', 'Invalidates earlier reviews') : chip('accepted', 'Keeps earlier reviews'),
        el('small', {}, `${x.title} · due ${when(x.due)} · ${x.required ? 'required' : 'optional'} · ${types(x.types)}`),
        x.instructions && el('small', {}, x.instructions))))),
    writable && canAnswer && has('requests.ask_waiver') && el('div', {class: 'actions'},
      el('button', {type: 'button', 'data-action': 'waiver', 'data-focus-key': 'waiver:' + i.request_id, 'data-focus-fallback': 'item:' + i.request_id, onclick: () => waiverDialog(i, v)}, 'Ask for a waiver…')));
}

function waiverDialog(i, v) {
  const reason = el('textarea', {rows: 4, required: true});
  const dialog = modal('Ask the firm to waive this item',
    el('p', {}, i.current_revision.title, ' ', chip(i.status)),
    el('p', {class: 'notice'}, 'The firm decides. The item stays as it is until the firm answers.'),
    el('form', {onsubmit: e => { e.preventDefault(); if (!reason.value.trim()) return showError(Error('Give a reason.')); dialog.close();
      act(() => write('requests.ask_waiver', {request_item_id: i.request_id, reason: reason.value}, v), r => `Waiver requested (${r.waiver_request_id}).`); }},
    el('label', {class: 'field'}, el('span', {}, 'Reason for the waiver'), reason),
    el('div', {class: 'form-actions'}, el('button', {type: 'button', onclick: () => dialog.close()}, 'Cancel'), el('button', {type: 'submit', class: 'primary'}, 'Send request'))));
}

// ---- submit ----
function submitForm(c, v) {
  const open = c.items.filter(i => !['accepted', 'waived'].includes(i.base_status));
  if (!drafts.submit.has(c.case_id)) drafts.submit.set(c.case_id, {ids: new Set(), prepared: []});
  const draft = drafts.submit.get(c.case_id);
  const boxes = open.map(i => {
    const box = el('input', {type: 'checkbox', 'data-item': i.request_id, 'data-focus-key': 'answer:' + i.request_id, 'aria-describedby': 'st-' + i.request_id});
    box.checked = draft.ids.has(i.request_id);
    box.onchange = () => { if (box.checked) draft.ids.add(i.request_id); else draft.ids.delete(i.request_id); };
    return {i, box};
  });
  const picker = el('input', {type: 'file', multiple: true, id: 'file-picker', 'data-focus-key': 'file-picker', accept: [...new Set(open.flatMap(i => i.current_revision.types))].join(',')});
  const chosen = el('ul', {class: 'chosen', 'aria-label': 'Chosen files'});
  const showChosen = () => chosen.replaceChildren(...draft.prepared.map((p, n) => {
    const expect = el('input', {class: 'hash', 'data-focus-key': 'expect:' + n, placeholder: '64 hexadecimal characters'});
    expect.value = p.expect; expect.oninput = () => { p.expect = expect.value; };
    return el('li', {'data-file': p.f.filename}, el('strong', {}, p.f.filename), ` · ${TYPE[p.f.mime_type] || p.f.mime_type} · ${size(p.size)}`,
      el('small', {}, 'SHA-256 computed in your browser: ', el('span', {class: 'hash', 'data-browser-sha': p.f.sha256}, p.f.sha256)),
      el('label', {class: 'field'}, el('span', {}, `Check against an expected SHA-256 for ${p.f.filename} (optional)`), expect));
  }));
  showChosen();
  picker.onchange = async () => {
    setBusy(true);
    try {
      draft.prepared = await Promise.all([...picker.files].map(async f => ({f: await transfer(f), size: f.size, expect: ''})));
      showChosen();
    } catch (e) { showError(e); } finally { setBusy(false); }
  };
  const late = c.after_cutoff && el('p', {class: c.late_submission_policy === 'reject' ? 'banner stop' : 'banner warn'}, `After the review cutoff: ${POLICY[c.late_submission_policy].toLowerCase()}.`);
  return panel('Send files',
    el('form', {id: 'submit-form', onsubmit: e => { e.preventDefault();
      const ids = boxes.filter(b => b.box.checked).map(b => b.i.request_id);
      if (!ids.length) return showError(Error('Choose at least one request this answers.'));
      if (!draft.prepared.length) return showError(Error('Choose at least one file.'));
      const files = draft.prepared.map(p => ({...p.f, sha256: p.expect.trim() || p.f.sha256}));
      act(async () => { const r = await write('submissions.add', {case_id: c.case_id, request_ids: ids, files}, v); drafts.submit.delete(c.case_id); return r; },
        r => { showReceipt(r.receipt); return `Received: receipt ${r.receipt.receipt_id}${r.duplicate ? ' (already recorded; this is the original receipt)' : ''}.`; }); }},
    el('fieldset', {class: 'checks'}, el('legend', {}, 'This answers'),
      open.length ? null : el('p', {class: 'muted'}, 'Every request is accepted or waived.'),
      ...boxes.map(({i, box}) => el('label', {}, box, el('span', {}, i.current_revision.title, el('small', {id: 'st-' + i.request_id}, `${i.request_id} · ${words(i.status).toLowerCase()} · accepts ${types(i.current_revision.types)}`))))),
    el('label', {class: 'field'}, el('span', {}, 'Files to send (up to 8)'), picker), chosen, late || null,
    el('p', {class: 'notice'}, 'Casefold stores the bytes it receives and computes their size and SHA-256 itself. A hash you enter is only checked against them.'),
    el('div', {class: 'form-actions'}, el('button', {type: 'submit', class: 'primary', 'data-focus-key': 'submit-send'}, 'Send'))));
}

function showReceipt(r) {
  const dialog = modal('Receipt ' + r.receipt_id,
    el('dl', {'data-receipt': r.receipt_id},
      el('dt', {}, 'Submission'), el('dd', {}, r.submission_id),
      el('dt', {}, 'Case'), el('dd', {}, r.case_id),
      el('dt', {}, 'Received'), el('dd', {}, when(r.submitted_at)),
      el('dt', {}, 'Sent by'), el('dd', {}, words(r.actor)),
      el('dt', {}, 'Standing'), el('dd', {}, chip(r.standing), r.eligible_for_review ? ' eligible for review' : ' not eligible for review')),
    el('h3', {}, 'Answers'),
    el('ul', {}, ...r.items.map(i => el('li', {}, `${i.title} (${i.request_id}, revision ${i.revision})`))),
    el('h3', {}, 'Files'),
    el('table', {}, el('thead', {}, el('tr', {}, el('th', {scope: 'col'}, 'File'), el('th', {scope: 'col'}, 'Size'), el('th', {scope: 'col'}, 'SHA-256 computed by Casefold'))),
      el('tbody', {}, ...r.files.map(f => el('tr', {}, el('td', {}, f.filename, el('small', {}, TYPE[f.mime_type] || f.mime_type)), el('td', {}, size(f.size)), el('td', {class: 'hash', 'data-receipt-sha': f.sha256}, f.sha256))))),
    el('div', {class: 'form-actions'}, el('button', {type: 'button', class: 'primary', onclick: () => dialog.close()}, 'Close')));
}

// ---- submission history ----
function submissionCard(s, v, writable) {
  const withdrawn = !!s.withdrawal, decided = s.decision_ids.length > 0;
  return el('article', {class: 'sub', tabindex: '-1', 'data-focus-key': 'sub:' + s.submission_id, 'data-submission-id': s.submission_id, 'data-withdrawn': String(withdrawn), 'data-eligible': String(s.eligible_for_review), 'data-standing': s.standing, 'aria-label': 'Submission ' + s.submission_id},
    el('div', {class: 'row'}, el('strong', {}, s.submission_id), ' ', chip(s.standing), !s.eligible_for_review && chip('archived', 'Not eligible for review'), withdrawn && chip('withdrawn')),
    el('small', {}, `${when(s.submitted_at)} · by ${words(s.actor).toLowerCase()} · receipt ${s.receipt_id}${withdrawn ? ' · withdrawn ' + when(s.withdrawal.withdrawn_at) : ''}${decided ? ' · decided (' + s.decision_ids.join(', ') + ')' : ''}`),
    el('ul', {class: 'files', 'aria-label': 'Answers'}, ...s.answers.map(a => el('li', {'data-answer': a.request_id, 'data-state': a.state},
      el('span', {}, `${itemTitle(a.request_id)} (${a.request_id}, revision ${a.revision})`), chip(a.state)))),
    el('ul', {class: 'files', 'aria-label': 'Files'}, ...s.files.map(f => el('li', {'data-file-id': f.file_id},
      el('strong', {}, f.filename), el('span', {class: 'muted'}, `${TYPE[f.mime_type] || f.mime_type} · ${size(f.size)}`),
      has('submissions.read') && el('button', {type: 'button', 'data-focus-key': 'download:' + f.file_id, 'aria-label': 'Download ' + f.filename, onclick: () => fetchFile(s, f)}, 'Download'),
      el('span', {class: 'hash'}, 'SHA-256 ' + f.sha256)))),
    el('div', {class: 'actions'},
      has('submissions.get') && el('button', {type: 'button', 'data-action': 'receipt', 'data-focus-key': 'receipt:' + s.submission_id, 'aria-label': 'Receipt for ' + s.submission_id, onclick: () => openReceipt(s)}, 'Receipt'),
      writable && !withdrawn && !decided && has('submissions.withdraw') && el('button', {type: 'button', 'data-action': 'withdraw', 'data-focus-key': 'withdraw:' + s.submission_id, 'data-focus-fallback': 'sub:' + s.submission_id, 'aria-label': 'Withdraw ' + s.submission_id, onclick: () => withdrawDialog(s, v)}, 'Withdraw…')));
}
async function openReceipt(s) {
  setBusy(true);
  try { showReceipt((await call('casefold.submissions.get', {submission_id: s.submission_id})).receipt); } catch (e) { showError(e); } finally { setBusy(false); }
}
async function fetchFile(s, f) {
  setBusy(true);
  try {
    const got = (await call('casefold.submissions.read', {submission_id: s.submission_id, file_id: f.file_id})).file;
    download(got.filename, got.mime_type, Uint8Array.from(atob(got.base64), ch => ch.charCodeAt(0)));
    ok(`Downloaded ${got.filename}.`);
  } catch (e) { showError(e); } finally { setBusy(false); }
}
function withdrawDialog(s, v) {
  const dialog = modal('Withdraw ' + s.submission_id + '?',
    el('p', {}, `Files: ${s.files.map(f => f.filename).join(', ')}`),
    el('p', {class: 'notice'}, 'The submission stays in the history, marked withdrawn, and its bytes stay readable. The items it answers will have no current file; an earlier file is not brought back.'),
    el('div', {class: 'form-actions'}, el('button', {type: 'button', onclick: () => { dialog.close(); ok('Nothing withdrawn.'); }}, 'Cancel'),
      el('button', {type: 'button', class: 'primary', onclick: () => { dialog.close();
        act(() => write('submissions.withdraw', {submission_id: s.submission_id}, v), r => `Withdrawn: ${r.submission_id} (${r.withdrawal_id}).`); }}, 'Withdraw')));
  return dialog;
}

// ---- reviews and notes ----
function decisionRow(d) {
  return el('div', {class: 'decision', 'data-decision-id': d.decision_id, 'data-applies': String(d.applies)},
    el('div', {class: 'row'}, el('strong', {}, itemTitle(d.request_id)), ' ', chip(d.decision), !d.applies && chip('superseded', 'No longer applies')),
    el('small', {}, `${d.decision_id} · ${d.request_id} revision ${d.revision}${d.submission_id ? ' · ' + d.submission_id : ''} · ${when(d.decided_at)}`),
    d.note && textBlock(d.note),
    !d.applies && el('p', {class: 'notice'}, 'A later revision of this request invalidated earlier reviews. The decision stays on record.'));
}
function notesPanel(c, v, writable) {
  const text = el('textarea', {'aria-label': 'Note to the firm', 'data-focus-key': 'note-text', placeholder: 'Write a note to the firm', maxlength: 4000});
  text.value = drafts.note.get(c.case_id) || '';
  text.oninput = () => drafts.note.set(c.case_id, text.value);
  const log = notes === null ? unavailable('the notes', 'notes.list')
    : el('div', {role: 'log', 'aria-label': 'Notes on this case'}, notes.length ? null : el('p', {class: 'muted'}, 'No notes yet.'),
      ...notes.map(n => el('div', {class: 'note ' + n.side, 'data-note-id': n.note_id, 'data-side': n.side}, textBlock(n.text), el('small', {}, `${n.side === 'firm' ? n.author + ', ' + listing.firm.name : n.author} · ${when(n.posted_at)}`))));
  return panel(notes === null ? 'Notes' : `Notes (${notes.length})`, log,
    el('p', {class: 'notice'}, 'A note never changes the status of a request.'),
    writable && has('notes.send') && el('form', {class: 'composer', onsubmit: e => { e.preventDefault(); if (!text.value.trim()) return showError(Error('Write a note first.'));
      act(async () => { const r = await write('notes.send', {case_id: c.case_id, text: text.value}, v); drafts.note.delete(c.case_id); return r; }, r => `Note sent (${r.note_id}).`); }},
    el('label', {class: 'field'}, el('span', {}, 'Note to the firm'), text), el('button', {type: 'submit', class: 'primary', 'data-focus-key': 'note-send'}, 'Send note')));
}

// ---- notice settings ----
function settingsPage() {
  const v = structuredClone(version);
  const box = el('input', {type: 'checkbox', id: 'email-notices', 'data-focus-key': 'email-notices'});
  box.checked = listing.email_notices;
  box.disabled = !has('notices.update');
  box.onchange = () => act(() => write('notices.update', {email_notices: box.checked}, v), r => r.email_notices ? 'Email notices are on.' : 'Email notices are off.');
  return el('div', {},
    el('h2', {tabindex: '-1'}, 'Notice settings'),
    panel('Email notices',
      el('label', {class: 'checks'}, el('span', {}, box, ' Email me a plain-text notice when the firm adds or revises a request, decides an item or posts a note')),
      el('p', {class: 'notice'}, 'On a case you cannot see, a notice says only that the case has new activity. Your own submissions and notes send no notice.')),
    panel('Account',
      el('dl', {class: 'facts'}, fact('Firm', listing.firm.name), fact('Client', listing.client.name),
        fact('You act as', listing.bound_actor === 'assistant' ? 'Assistant to ' + listing.client.name : listing.client.name),
        fact('Firm time zone', listing.firm.time_zone))));
}

// ---- start ----
(async () => {
  try {
    const token = new URLSearchParams(location.hash.slice(1)).get('access');
    if (token) { history.replaceState(null, '', location.pathname); ({csrf} = await request('/session', 'POST', {token})); }
    else ({csrf} = await request('/session'));
    await refresh();
    ok('Ready.');
  } catch (e) { showError(e); }
})();
