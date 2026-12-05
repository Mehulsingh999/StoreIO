# StoreIO — 2-minute demo walkthrough

A script for a short screen recording that shows the core loop: StoreIO catches a billing mistake, drafts the fix, and proposes a reorder — the owner only approves.

Before recording: open **Settings → Demo data** and click **Load demo data**. This adds a fixed, realistic set of suppliers, bills and approvals (and nothing of yours) so the recording is reproducible every time.

## Script

**1. Upload a bill → overcharge flagged (0:00–0:30)**
- Open **Bills**.
- Say: *"Here's a supplier bill I just got — I'll drop it in."*
- Drag a bill image onto the upload area (or click to browse) and pick a store.
- While it processes, say: *"StoreIO reads it, checks the math against what's printed, and checks it against what we agreed to pay."*
- Click into the new bill once it appears. Point at the highlighted line: *"This one's priced above our agreed rate — StoreIO caught it automatically."*

**2. Approve the credit request + show the drafted email (0:30–1:00)**
- Open **Approvals** (or click back to the demo data already loaded).
- Point at a **Credit request** card — Brightvale Distributors, $16.80 over on bill #1: *"StoreIO already queued a credit request — it never sends anything on its own."*
- Click **Draft credit email**. Say: *"It writes the email for me, fact-checked against the actual numbers — I just copy it or open it in my mail app."*
- Click **Approve** on the credit request. Say: *"One click, and it's logged as handled."*

**3. Ask the copilot what's running low (1:00–1:30)**
- Open **Ask StoreIO**.
- Type: *"What's running low and what should I reorder?"*
- While it thinks, say: *"It's actually checking live stock and sales, not guessing."*
- Point at the tool-call chips above the answer: *"You can see exactly what it looked up."*

**4. Show the approval it created (1:30–2:00)**
- Open **Approvals** and point at a new **Purchase order** (or **Stock transfer**) card.
- Say: *"It never places an order by itself — it proposes one, with the reason in plain English, and I approve or reject it."*
- Click **Approve**. Say: *"That's the whole loop: it watches, it catches problems, it drafts the fix — I stay in control of every dollar that moves."*

## After recording

Back in **Settings → Demo data**, click **Clear demo data** to remove everything the demo added, leaving your real data untouched.
