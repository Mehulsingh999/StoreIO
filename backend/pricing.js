// backend/pricing.js
// $ per million tokens. Ratios follow Anthropic's published caching discount
// structure (cache writes ~1.25x base input, cache reads ~0.1x base input)
// even where the exact base rate for a given model id is an estimate —
// label any cost derived from this as an estimate, not an invoice.
const RATES = {
  "claude-haiku-4-5":  { input: 1,  output: 5 },
  "claude-sonnet-4-6": { input: 3,  output: 15 },
};
const DEFAULT_RATE = { input: 3, output: 15 };

const rateFor = (model) => RATES[model] || DEFAULT_RATE;

// usage: { input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens }
// as returned verbatim by the Anthropic Messages API.
const calcCost = (model, usage = {}) => {
  const r = rateFor(model);
  const input      = usage.input_tokens ?? 0;
  const output     = usage.output_tokens ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  const cacheRead  = usage.cache_read_input_tokens ?? 0;

  const cost =
    (input      / 1_000_000) * r.input +
    (cacheWrite / 1_000_000) * r.input * 1.25 +
    (cacheRead  / 1_000_000) * r.input * 0.1 +
    (output     / 1_000_000) * r.output;

  return Number(cost.toFixed(6));
};

module.exports = { calcCost, rateFor, RATES };
