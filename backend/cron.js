// backend/cron.js
// Scheduled agent runs. Required only from server.js (never from tests),
// so test runs never start a real timer.
const cron = require("node-cron");
const { runRestockAgent } = require("./agents/restock");

const start = () => {
  // Every day at 6am server time.
  cron.schedule("0 6 * * *", async () => {
    try {
      const result = await runRestockAgent({ apiKey: process.env.ANTHROPIC_API_KEY });
      console.log(`[cron] Restock agent: checked ${result.checked}, proposed ${result.proposed}`);
    } catch (e) {
      console.error("[cron] Restock agent failed:", e.message);
    }
  });
};

module.exports = { start };
