# StoreIO — Architecture

**The AI back office for your store.** Checks every supplier bill, catches
overcharges, and runs a restock agent and anomaly watcher in the
background — all propose-only, nothing touches stock without a human
approving. React/Vite frontend on Netlify, Express + sql.js backend on
Railway, Anthropic Claude for vision/chat/agent reasoning.

## Folder structure

```
storeio/
├── backend/                   Express API (Railway)
│   ├── server.js              Middleware, CORS allowlist, route mounting, cron start, listen
│   ├── policy.js               Gate every write (tool call, agent, MCP call) passes through
│   ├── pricing.js              $/token rates per model + cost calculator
│   ├── cron.js                 node-cron: restock agent daily at 6am
│   ├── db/
│   │   ├── database.js        sql.js wrapper: run/get/all/batch, schema, seed
│   │   └── store.db           SQLite file (persisted to DB_PATH)
│   ├── middleware/auth.js     JWT verification (`auth`) + role check (`admin`)
│   ├── routes/
│   │   ├── auth.js             POST /login
│   │   ├── catalog.js          Outlets / categories / products CRUD
│   │   ├── inventory.js        Inventory read/write, restock log, /overview (days-of-cover)
│   │   ├── import.js           Excel catalog import, sales CSV import (+ /preview), template
│   │   ├── approvals.js        List / approve / reject held actions, /credit-email draft
│   │   ├── bills.js            Upload + read bills, serve bill images
│   │   ├── agents.js           POST /restock/run, /anomaly/run
│   │   ├── suppliers.js        Suppliers + agreed prices + overcharges caught
│   │   ├── insights.js         Anomaly Watcher findings
│   │   ├── dashboard.js        GET /today — Today page's one-call summary
│   │   ├── usage.js            GET /summary — cost/cache/request rollups
│   │   └── chat.js             AI assistant — agent loop over tools
│   ├── tools/                  One module per AI tool (name/schema/validate/run/apply)
│   │   ├── helpers.js          Shared store/SKU resolution, cost lookup
│   │   ├── searchProducts.js, getStock.js, getSales.js, lowStock.js, getInsights.js  (read-only)
│   │   └── adjustStock.js, proposeOrder.js, proposeTransfer.js                       (writes)
│   ├── bills/                  The bill pipeline
│   │   ├── visionRead.js        Forced-tool-call vision extraction
│   │   ├── mathCheck.js         qty×price=total, lines=subtotal, +tax=total
│   │   ├── runOcr.js            tesseract.js word+bbox extraction
│   │   ├── ocrRowCheck.js       Groups OCR words into rows, checks price-per-row
│   │   ├── matchProducts.js     Exact SKU then fuzzy name match ("new product" if neither)
│   │   ├── fuzzyMatch.js        Dice-coefficient string similarity
│   │   ├── priceAudit.js        >3% over agreed price = overcharge, $ computed
│   │   ├── pdfToImage.js        Renders PDF page 1 to PNG (pdfjs-dist + @napi-rs/canvas)
│   │   ├── approvalHandlers.js  Registers receive_bill / credit_request with policy.js
│   │   └── pipeline.js          Orchestrates all of the above
│   ├── agents/                  The 3 agents — propose/insight only, never act
│   │   ├── restockLogic.js, restock.js         days-of-cover → transfer vs. order
│   │   ├── anomalyLogic.js, anomaly.js         price creep, repeat overcharges, shrink
│   │   └── creditEmailLogic.js, credit_email.js  drafts + fact-check + position-bias judge
│   ├── mcp/server.js            MCP (stdio) — same tools, same policy gate
│   ├── samples/                 5 generated sample bills (image + ground-truth JSON) + generate.js
│   └── tests/                   Jest + supertest, DB mocked via jest.mock
│
├── frontend/                    React SPA (Netlify)
│   ├── src/
│   │   ├── App.jsx              Router + ThemeProvider + AppProvider
│   │   ├── api/index.js         fetch wrapper; attaches Bearer token; VITE_API_URL
│   │   ├── design/
│   │   │   ├── tokens.css       Color/font/spacing tokens, light+dark via [data-theme]
│   │   │   ├── ThemeContext.jsx Light/dark state, defaults to system, persisted
│   │   │   └── components.jsx   Card, Button, Pill, StatTile, Empty, SectionTitle, Input
│   │   ├── layout/AppLayout.jsx Sidebar (store switcher, nav, pending-approvals badge), topbar
│   │   ├── contexts/AppContext.jsx  Shared outlets list + selected store
│   │   └── pages/                Today, Bills, BillDetail, Approvals, Inventory, Suppliers,
│   │                              AskStoreIO (chat), Settings, Login
│   └── netlify.toml              Build config + SPA redirect
│
├── evals/                        20 known-answer copilot questions + 5-bill ground-truth scoring
│   ├── seed.js, questions.json, run.js
├── docs/MCP.md                   Claude Desktop setup
├── netlify.toml                  Root-level: proxies /api/* to the Railway URL
└── .gitignore
```

## Database (sql.js / SQLite, file at `DB_PATH`)

| Table | Purpose | Key columns |
|---|---|---|
| `outlets` | Store locations | `id`, `name` (unique), `address` |
| `categories` | Per-outlet category tree (self-referencing) | `id`, `name`, `parent_id`, `outlet_id` |
| `products` | Catalog items — **scoped to one outlet each** (a SKU sold at two stores is two rows) | `id`, `name`, `category_id`, `outlet_id`, `price`, `sku` |
| `inventory` | On-hand quantity per product+outlet | `product_id`, `outlet_id`, `quantity`, `low_stock_threshold`, UNIQUE(product_id, outlet_id) |
| `restock_log` | Append-only ledger of every quantity change (signed `qty_added`) | `product_id`, `outlet_id`, `qty_added`, `note`, `by_user`, `created_at` |
| `sales` | Sales recorded from a POS CSV import (distinct from `restock_log`, which also covers manual adjustments) | `product_id`, `outlet_id`, `qty`, `unit_price`, `sale_date`, `source` |
| `users` | Login accounts | `id`, `username`, `password_hash` (bcrypt), `role`, `outlet_id` |
| `approvals` | Held actions awaiting a manager decision | `id`, `type` (`adjustment`/`order`/`transfer`/`receive_bill`/`credit_request`), `payload` (JSON), `reason`, `status`, `created_by`, `created_at`, `decided_by`, `decided_at` |
| `audit_log` | Every tool call, whether run or held | `tool`, `args` (JSON), `decision`, `reason`, `user`, `created_at` |
| `usage` | Per-Anthropic-call token/cost log | `model`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens`, `cost_usd`, `route`, `user` |
| `suppliers` | Auto-created from bills (or manually) | `id`, `name` (unique), `email`, `contact` |
| `supplier_prices` | Agreed price history per supplier+SKU | `supplier_id`, `sku`, `agreed_price`, `effective_date` |
| `bills` | One row per uploaded supplier bill | `supplier_id`, `invoice_number`, `bill_date`, `store_id`, `image_path`, `status` (`processing`/`verified`/`escalated`/`needs_human`/`received`), `subtotal`, `tax`, `total`, `model_used`, `checks` (JSON) |
| `bill_lines` | Extracted + matched + audited line items | `bill_id`, `description`, `qty`, `unit_price`, `line_total`, `sku`, `product_id`, `match_confidence`, `overcharge_amount` |
| `insights` | Anomaly Watcher findings | `type`, `severity`, `store_id`, `sku`, `supplier_id`, `impact_usd`, `explanation` |

`restock_log` is the legacy "sold" signal the chat tools (`get_sales`,
`low_stock`) derive from negative deltas; `sales` is the real POS-backed
signal the Anomaly Watcher's shrink check compares against. A store that
hasn't imported sales CSVs yet will see every `restock_log` decrease as
"unexplained" — that's expected until real sales data exists.

Persistence: sql.js is in-memory; `database.js` debounce-writes the whole DB
to `DB_PATH` on every mutation, or once at the end for bulk operations
(`batch()` — Excel/CSV import, approval decisions, the bill pipeline).

## API routes

All mounted under `/api` in `server.js`. Two intentional unauthenticated
routes: `POST /api/auth/login` (that *is* the auth step) and `GET
/api/health` (Railway's health check). Every other route requires a valid
JWT (`auth` middleware).

| Area | Routes |
|---|---|
| Catalog | `GET/POST/DELETE /api/catalog/{outlets,categories,products}`, `PUT /api/catalog/products/:id` |
| Inventory | `GET /api/inventory`, `/alerts`, `/overview` (+ days-of-cover), `PUT /:product_id/:outlet_id`, `GET /log` |
| Import | `POST /api/import/excel`, `POST /api/import/sales` (+ `/preview` for column mapping), `GET /api/import/template` |
| Approvals | `GET /api/approvals`, `POST /:id/approve` (applies in a `db.batch()` transaction), `POST /:id/reject`, `GET /:id/credit-email` |
| Bills | `POST /api/bills` (multipart, runs the full pipeline), `GET /api/bills`, `GET /api/bills/:id`, `GET /api/bills/:id/image` |
| Agents | `POST /api/agents/restock/run`, `POST /api/agents/anomaly/run` |
| Suppliers | `GET/POST /api/suppliers`, `GET /api/suppliers/:id`, `POST /api/suppliers/:id/prices` |
| Insights | `GET /api/insights` |
| Dashboard | `GET /api/dashboard/today` |
| Usage | `GET /api/usage/summary` |
| Chat | `POST /api/chat` |

## Auth

JWT-based, unchanged in shape from 1.1: `POST /api/auth/login` checks
`username`/`password_hash` (bcrypt) and signs a 24h token. **No default
account** — `database.js`'s `seed()` creates exactly one admin from
`ADMIN_EMAIL`/`ADMIN_PASSWORD` on first boot (empty `users` table), hashed,
and refuses to boot a usable login if those env vars are absent rather than
falling back to anything. The frontend attaches `Authorization: Bearer
<token>` to every request; a `401` clears storage and reloads to login.

CORS is a real allowlist (`server.js`): `FRONTEND_URL` (comma-separated) +
fixed localhost dev origins — not "allow everything," which is what this
was before the 2.0 security pass.

## Chat / AI assistant (`routes/chat.js`, `policy.js`, `tools/`)

Native Anthropic tool calling with prompt caching, not prompt-stuffing:

1. System prompt is static (store names + counts only — a "directory," not
   inventory data) and cached (`cache_control` on the system block and on
   the last tool definition). Today's date is stamped onto the newest user
   turn instead, so it never busts the cache the way putting it in
   `system` would.
2. A bounded loop (max 6 rounds, model from `CHAT_MODEL`, default
   `claude-haiku-4-5`) sends tool definitions + conversation. Each
   `tool_use` is validated (`tool.validate()` — error messages tell the
   model exactly how to fix the call) and run through **`policy.js`**:
   - Read tools always execute.
   - `adjust_stock` executes immediately only if `|delta| ≤ 10`; otherwise
     a pending `approvals` row.
   - `propose_order` / `propose_transfer` **never** touch stock — every
     call creates an approval. Orders are flagged `needsReview` if the
     total exceeds $500 or any line is priced >10% over last known cost.
   - Every call is written to `audit_log`.
3. Every real Anthropic call's `usage` (input/output/cache tokens) is
   logged to the `usage` table with a computed `cost_usd` (`pricing.js`).
4. Held actions only take effect when a manager approves (`policy.js`'s
   `applyApproval`, dispatching to each tool's or agent module's `apply()`
   inside a `db.batch()` transaction).

`STRONG_MODEL` (default `claude-sonnet-4-6`) is reserved for the bill
pipeline's escalation path — chat never uses it.

## The bill pipeline (`bills/pipeline.js`)

See the README for the flow diagram. In order: vision read (forced
`record_bill` tool call) → math check → OCR row check (real `tesseract.js`
OCR, words grouped into printed rows, each line's price checked against its
row — catches a price the vision model attributed to the wrong line even
when its own arithmetic is internally consistent) → escalate once with
`STRONG_MODEL` if either check hard-fails → match lines to products (exact
SKU, then fuzzy name, else "new product") → audit against
`supplier_prices` (>3% over = overcharge) → persist bill + lines +
`receive_bill` approval (+ `credit_request` approval if any line is
overcharged), all in one `db.batch()` transaction. PDFs are rasterized to
PNG first (`pdfToImage.js`) so OCR and vision both only ever see images.

## The three agents (`backend/agents/`)

All **propose-only** — same as chat tools, every write-capable action goes
through `policy.js` and lands in `approvals`, never touches stock directly.

- **Restock** (`restock.js`): plain code computes `days_of_cover = on_hand /
  (sold_30d / 30)` per store+SKU; below 7 days, transfers from a store with
  >21 days of cover if one exists, else orders from the cheapest supplier on
  file. Haiku writes only the one-sentence reason (falls back to a
  templated sentence if the API call fails — never blocks the decision).
  Runs on `POST /api/agents/restock/run` and daily at 6am (`cron.js`).
- **Anomaly Watcher** (`anomaly.js`): three plain-code checks — price creep
  (>10% over 90 days), repeated overcharges by one supplier (≥2 in 90
  days), possible shrink (inventory decrease not covered by `sales` rows).
  Writes to `insights`; Haiku explains from the computed facts, never
  supplies its own numbers.
- **Credit email drafts** (`credit_email.js`): two drafts per
  `credit_request` approval, each fact-checked in code (`creditEmailLogic.js`
  — stated amount matches the computed overcharge, invoice number present,
  a specific "by \<date\>" ask, no banned phrases). If both pass, a Haiku
  judge picks the better one in both display orders; a flip between orders
  means position bias, not a real preference, so both drafts go to the
  owner instead of a silent pick. Never auto-sent — the UI only offers
  Copy / "Open in email app."

The Store Manager Copilot (chat) adds `get_insights(store)` to read the
Anomaly Watcher's findings conversationally.

## MCP server (`backend/mcp/server.js`)

Exposes the read tools + `propose_order`/`propose_transfer` over stdio
(`npm run mcp`), through the exact same `policy.gate()` — a transfer
proposed from Claude Desktop lands in Approvals identically to one from
chat. `adjust_stock` is not exposed (its auto-apply path doesn't fit
"everything lands in Approvals"). See `docs/MCP.md`.

## Evals (`evals/`)

`npm run eval` (from repo root) seeds a small deterministic dataset
(`evals/seed.js`) — NOT the dev database — so the 20 questions in
`questions.json` have hand-computable expected numbers, then scores the
live chat endpoint against them (does the expected number appear in the
reply) and the bill pipeline against the 5 generated samples in
`backend/samples/` (per-field qty/unit_price/line_total accuracy, plus
overcharge-detection correctness). **Always shows an estimated cost and
waits for a yes before spending anything real.**

## Environment variables

**Backend** (`backend/.env`, gitignored):

| Var | Required | Notes |
|---|---|---|
| `PORT` | no | default 3001 |
| `JWT_SECRET` | yes | signs/verifies login tokens |
| `FRONTEND_URL` | yes (prod) | comma-separated CORS allowlist |
| `ANTHROPIC_API_KEY` | yes | vision + chat + agents |
| `CHAT_MODEL` | no | default `claude-haiku-4-5` — chat + agents + bill first read |
| `STRONG_MODEL` | no | default `claude-sonnet-4-6` — bill pipeline escalation only |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | yes (first boot) | seeds the one admin account; no default login exists |
| `DB_PATH` | no | SQLite file path; Railway volume in prod (`/data/store.db`); bill images live alongside it at `<dir>/bills/` |

**Frontend** (`frontend/.env`, gitignored, Vite build-time): `VITE_API_URL`
(blank = same-origin, relying on the root `netlify.toml`'s `/api/*` proxy
in production).

## Deployment

See the README's Deployment section for the exact Railway/Netlify steps —
nothing has been deployed by this work; those are the steps to do it.
