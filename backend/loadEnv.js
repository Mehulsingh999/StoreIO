// backend/loadEnv.js
// Loads backend/.env by its own path (not process.cwd()) and sanitizes
// ANTHROPIC_API_KEY once at the source, so every downstream reader of
// process.env.ANTHROPIC_API_KEY gets a clean value — a trailing \r from a
// Windows-edited .env, stray wrapping quotes, or leading/trailing
// whitespace will otherwise break the Anthropic request header silently.
const path = require("path");

const loadEnv = () => {
  require("dotenv").config({ path: path.join(__dirname, ".env") });
  if (process.env.ANTHROPIC_API_KEY) {
    process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY
      .trim()
      .replace(/^['"]|['"]$/g, "");
  }
};

module.exports = { loadEnv };
