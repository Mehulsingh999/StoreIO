# StoreIO

**The AI back office for your store.**
Every bill checked. Every overcharge caught. You just approve.

StoreIO reads your supplier bills, checks the math and the printed prices
against what OCR actually sees, flags overcharges against your agreed
prices, and keeps a restock agent and an anomaly watcher running in the
background — all proposing, never acting without a human approving. It
works next to any POS: no integration, just a CSV export.

It is not an inventory-counting app. Inventory is the side effect; catching
what a supplier got wrong on an invoice is the point.

## Screenshots

| Today | Approvals | Bill detail |
|---|---|---|
| ![Today](docs/screenshots/new-today.jpg) | ![Approvals](docs/screenshots/new-approvals.jpg) | ![Bill detail](docs/screenshots/new-bill-detail.jpg) |

### Before / after the 2.0 redesign

| | 1.1 | 2.0 |
|---|---|---|
| Login | ![old login](docs/screenshots/old-login.jpg) | ![new login](docs/screenshots/new-login.jpg) |
| Home | ![old dashboard](docs/screenshots/old-dashboard.jpg) | ![new today](docs/screenshots/new-today.jpg) |
| Inventory | ![old inventory](docs/screenshots/old-inventory.jpg) | ![new inventory](docs/screenshots/new-inventory.jpg) |
| Chat | ![old chat](docs/screenshots/old-chat.jpg) | ![new chat](docs/screenshots/new-chat.jpg) |

Worth noticing in the login pair specifically: the old one prints "Default
credentials: boss / boss123" directly on the page — the exact default login
the 2.0 security pass removed.

## How it works

```mermaid
flowchart LR
    subgraph Capture
        U[Upload a bill<br/>jpg/png/webp/pdf] --> V[Vision read<br/>claude-haiku-4-5]
    end
    subgraph Verify
        V --> M[Math check<br/>qty×price=total]
        V --> O[OCR row check<br/>tesseract.js]
        M -- fails --> E[Escalate to<br/>claude-sonnet-4-6]
        O -- fails --> E
        E --> M2[Re-check]
    end
    subgraph Act
        M2 --> P[Policy gate]
        M -- passes --> P
        P -->|match + audit price| A1[receive_bill<br/>approval]
        P -->|overcharge found| A2[credit_request<br/>approval]
    end
    A1 --> H[Human approves/rejects]
    A2 --> H
    H -->|approve| S[(Stock + DB)]
```

**The bill pipeline** (`backend/bills/`): a vision model reads the bill into
structured lines via a forced tool call; plain code checks the arithmetic
and cross-checks each line's price against a real OCR pass over the image
(catches a swapped price that the vision model's own math still "adds up");
if either check fails, it re-reads once with a stronger model. Lines are
matched to catalog products by SKU then fuzzy name match — an unmatched item
is flagged "new product," never force-matched. Prices are audited against
`supplier_prices`; anything >3% over gets a `credit_request` approval with
the computed $ amount.

**The policy gate** (`backend/policy.js`): every tool call — from chat, from
the bill pipeline, from the restock agent, from the MCP server — passes
through one gate. Reads always run. Writes either apply immediately (small
stock adjustments) or create a row in `approvals` and stop — nothing in
StoreIO touches stock without either passing a small-change threshold or a
human clicking Approve.

**The three agents** (`backend/agents/`), all propose-only, never act:
- **Restock** — plain-code days-of-cover math decides transfer vs. new
  order from the cheapest supplier on file; Haiku only writes the one-line
  reason shown to the manager.
- **Anomaly Watcher** — price creep, repeated overcharges by one supplier,
  stock drops with no matching recorded sale (possible shrink) — all
  computed facts first, Haiku explains them afterward, never invents a
  number.
- **Credit email drafts** — two drafts, fact-checked in code (amount
  matches the computed overcharge, invoice number present, asks for a
  credit by a specific date, no rude language), then judged in both
  display orders — if the judge's pick flips with order, both drafts go to
  the owner instead of a silent, possibly-biased pick. Nothing is ever sent
  automatically.

## Architecture

```
storeio/
├── backend/            Express API (Railway)
│   ├── server.js       Routes, CORS allowlist, cron
│   ├── policy.js        The gate every tool/agent write passes through
│   ├── pricing.js        $/token rates + cost calculator
│   ├── tools/            search_products, get_stock, get_sales, low_stock,
│   │                      get_insights, adjust_stock, propose_order,
│   │                      propose_transfer — used by chat AND the MCP server
│   ├── bills/            Vision read, math check, OCR row check, fuzzy
│   │                      product match, price audit, pipeline orchestrator
│   ├── agents/           restock.js, anomaly.js, credit_email.js
│   ├── mcp/server.js     MCP (stdio) — same tools, same policy gate
│   ├── db/database.js    sql.js wrapper — schema, seed, persist
│   └── routes/           auth, catalog, inventory, import (excel + sales
│                          CSV), approvals, bills, agents, suppliers,
│                          insights, dashboard, usage, chat
├── frontend/            React/Vite SPA (Netlify)
│   └── src/design/       tokens.css (design system), ThemeContext
├── evals/               20 known-answer copilot questions + 5 ground-truth
│                         sample bills; `npm run eval`
├── docs/MCP.md           Claude Desktop setup
└── ARCHITECTURE.md       Full technical reference
```

Full route list, DB schema, and auth details: see [ARCHITECTURE.md](ARCHITECTURE.md).

## Running it locally

### Backend
```bash
cd backend
npm install
# Edit .env — set ANTHROPIC_API_KEY, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD
npm run dev
```
There is no default login. On first boot with an empty `users` table, the
server seeds exactly one admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD`
(hashed before storage) — set both first, or there's no way to log in.

### Frontend
```bash
cd frontend
npm install
# create frontend/.env with: VITE_API_URL=http://localhost:3001
npm run dev
```
Open http://localhost:5173 and log in with `ADMIN_EMAIL` / `ADMIN_PASSWORD`.

### MCP server (optional, for Claude Desktop)
```bash
cd backend
npm run mcp
```
See [docs/MCP.md](docs/MCP.md) for the Claude Desktop config.

### Tests
```bash
cd backend && npm test
```

## Evals

```bash
npm run eval
```
Scores the copilot against 20 known-answer questions (`evals/questions.json`)
and the bill pipeline against 5 generated sample invoices with ground truth
(`backend/samples/`). **Shows an estimated cost and waits for a yes before
making any real API call** — pass `--yes` to skip the prompt (CI only; never
skip it interactively without reading the estimate first).

Last real run (model: `claude-haiku-4-5`, live `ANTHROPIC_API_KEY`):

| Metric | Result |
|---|---|
| Copilot accuracy | 20/20 (100%) |
| Bill field accuracy (qty/unit price/line total) | 39/39 (100%) |
| Overcharge detection | 5/5 |
| Avg cost / question | $0.0071 |
| Avg cost / bill | $0.0029 |
| Cache hit rate | 0% (single-run eval — nothing to hit yet; expect this to rise with repeated real usage within the cache TTL) |
| Escalation rate (bills) | 0% (no bill needed the strong-model retry) |
| Total spend | $0.1568 |

Catching this one is worth calling out: the first real run only scored 2/5
on overcharge detection, because `evals/seed.js`'s own test catalog
happened to reuse the exact same product names ("Dark Roast Blend", "Green
Tea Box", …) as `backend/samples/`'s bill ground truth. With no SKU printed
on the sample images, the pipeline's fuzzy name-match correctly fell back
to matching by name — and matched the *wrong* same-named product from the
unrelated fixture, auditing against that product's price instead of the
bill's intended one. Fixed by giving the two fixtures non-colliding names
and a dedicated store carrying the bill samples' own catalog.

## Excel / CSV import formats

**Catalog (Excel)** — Settings → Bulk-import catalog:

| Column | Required | Description |
|---|---|---|
| outlet | ✅ | Store name |
| category | ✅ | Top-level category |
| subcategory | | 2nd level |
| sub_subcategory | | 3rd level |
| product | ✅ | Product name |
| price | | Price in $ |
| quantity | | Stock count |
| sku | | SKU code |

**Sales (CSV)** — Settings → Import sales from your POS, with a
column-mapping step for exports that don't use these exact headers:

| Column | Description |
|---|---|
| date | Sale date |
| store | Store name |
| sku | Product SKU |
| qty | Units sold |
| price | Unit price |

## Deployment

Not deployed by this change — here's exactly what to do.

### Railway (backend)

1. New Railway project, connect the repo (or push via CLI).
2. Set these environment variables (names only — set your own values):
   `JWT_SECRET`, `FRONTEND_URL`, `ANTHROPIC_API_KEY`, `ADMIN_EMAIL`,
   `ADMIN_PASSWORD`, `DB_PATH`, `NODE_ENV`. Optional: `CHAT_MODEL`
   (default `claude-haiku-4-5`), `STRONG_MODEL` (default
   `claude-sonnet-4-6`), `PORT` (Railway sets this automatically).
3. Attach a **Volume**, mounted at `/data`. Set `DB_PATH=/data/store.db` —
   `database.js` defaults to exactly this path if `DB_PATH` is unset, but
   setting it explicitly is clearer. Uploaded bill images are stored at
   `/data/bills/` (derived from `DB_PATH`'s directory) — the same volume
   covers both automatically.
4. Deploy. `railway.json` already points at `node server.js` with a
   `/api/health` health check.
5. After the Netlify deploy below, come back and set `FRONTEND_URL` to the
   live Netlify URL, then redeploy — this is what locks CORS down to just
   your frontend.

### Netlify (frontend)

1. Connect the repo. Base directory `frontend`; build command and publish
   directory are already set in `frontend/netlify.toml` (`npm run build` →
   `dist`).
2. Set `VITE_API_URL` to the Railway backend URL — **or** rely on the
   **root** `netlify.toml`'s `/api/*` redirect, which currently points at
   `https://storeio-production.up.railway.app`. If your Railway service's
   URL differs from that, update the root `netlify.toml` before deploying,
   or set `VITE_API_URL` and remove the redirect — don't leave both
   pointing at different places.
3. Deploy. The SPA catch-all redirect (also in `frontend/netlify.toml`)
   keeps client-side routes from 404ing on reload.
