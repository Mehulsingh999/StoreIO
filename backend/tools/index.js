// backend/tools/index.js
const searchProducts   = require("./searchProducts");
const getStock          = require("./getStock");
const getSales          = require("./getSales");
const lowStock          = require("./lowStock");
const adjustStock       = require("./adjustStock");
const proposeOrder      = require("./proposeOrder");
const proposeTransfer   = require("./proposeTransfer");
const getInsights       = require("./getInsights");

const TOOLS = [searchProducts, getStock, getSales, lowStock, getInsights, adjustStock, proposeOrder, proposeTransfer];

const TOOL_MAP = Object.fromEntries(TOOLS.map(t => [t.name, t]));

// What gets sent to the Anthropic API's `tools` param.
const ANTHROPIC_TOOL_DEFS = TOOLS.map(({ name, description, input_schema }) => ({ name, description, input_schema }));

const READ_TOOL_NAMES = new Set(["search_products", "get_stock", "get_sales", "low_stock", "get_insights"]);

module.exports = { TOOLS, TOOL_MAP, ANTHROPIC_TOOL_DEFS, READ_TOOL_NAMES };
