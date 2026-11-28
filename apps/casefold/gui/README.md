# Casefold Web App

`index.html` and `src/app.js` are Casefold's own client-portal pages; the shared public Web Host (`runtime/web/server.cjs`) serves them and forwards only the Agent MCP tools the run's policy allows. `src/view.js` is the compatible reviewer renderer. `contribution/gui.json` declares the page with the `pale.web` extension.

From the repository root:

```sh
node runtime/web/server.cjs --app casefold --registry apps/casefold/registry.json --run web-demo --profile sandbox
```

Open the access link the Host prints. `apps/casefold/registry.json` lists only this package, so the Host serves it without a change to the repository's `apps.registry.json`. Seed, reset, time and firm events stay on the separate Infra MCP connection; the page has no route to them.

## Pages

- **Cases:** the case list (status, your access, cutoff, items by status; only ID, title and "No access" under `none`) and a case: its cutoff and late-submission policy, banners for a closed case, view-only access and a passed cutoff; each request item with its current revision, derived status (overdue included), current file, the reviewer's latest decision, the latest waiver request and the revision history; a file picker that submits chosen files against chosen items (bytes through the shared `transfer` helper, the browser's SHA-256 shown, an optional expected SHA-256 to check); the receipt; the submission history with current, superseded, withdrawn and archived files, their SHA-256 and Download; withdraw with a confirmation; ask for a waiver; review decisions with notes and whether they still apply; notes to and from the firm.
- **Notice settings:** the plain-text email notice preference and the account (firm, client, who you act as, the firm's time zone).

All 13 Agent tools are used, each only when the run's policy offers it (the browser check records every tool the page itself calls). Times are shown in the firm's time zone.

## Access rules in the page

- `none`: the page shows only what `cases.list` returns (ID, title, access) and reads nothing else about the case.
- `view`: everything is readable; there is no file picker, note box, waiver or withdraw control.
- A closed case: read-only, with a banner.
- After the cutoff the file picker stays, with a banner naming the policy, and the App decides: `reject` is refused with `after_cutoff`, `archive_only` stores and receipts the file as archived, `accept_for_review` marks it late.

Hiding a control is not the check: the App refuses the same write sent straight to the Host (`tests/browser.test.cjs`).

## How it talks to the App

Every value shown comes from a Casefold read on each refresh; there is no browser-side business store, and the page derives no status, standing, access or timing itself. Loads run one after another, and every read of a refresh must report the same version; if the firm changes the case part way through, the refresh is read again (at most three times), so the page never pairs older content with a newer version. A write carries the version of the content shown, so a stale view reports the conflict instead of overwriting. After any write, committed or refused, the page reads the App again, so no control keeps a state the App refused; unsent input (note text, chosen files, ticked items) is kept. An unchanged retry after an unknown outcome reuses its `request_id` and version, so a lost response does not repeat a committed effect. Focus stays on the control that started an action. App text is inserted as text, never as HTML. Styles beyond the shared stylesheet come from a constructed stylesheet, with muted text at 4.5:1 or more.

## Browser check

```sh
node apps/casefold/tests/browser.test.cjs     # or, in apps/casefold: npm run browser
```

Checks with real clicks, keys, file choices and form entry, each compared with the same state read through MCP, plus the Host boundary for this App (access link, CSRF, origin, Host header, management tools, hidden files), the network traffic under `none`, a firm event during a refresh, refused writes, markup in every text field, keyboard and focus, and a policy without some read tools. Screenshots and `report.json` go to `.artifacts/web/casefold/`. The ordered evidence sequences are captured by `tests/evidence.capture.cjs`; see `evidence/README.md`.

## Not in the page

- Seed, reset, time and firm events (requests, revisions, decisions, firm notes, cutoff, access, closure): Infra only.
- Files and Mail: the Agent reads a file from Files and submits it here; Mail receives the notices. Both demonstrations are the next milestone.
