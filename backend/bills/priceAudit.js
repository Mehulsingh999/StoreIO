// backend/bills/priceAudit.js
const OVERCHARGE_MARKUP = 0.03;

// A price more than 3% above agreed is an overcharge.
// amount = (billed - agreed) * qty. Returns null if there's no agreed price
// to compare against (can't flag what we have no reference for).
const auditLine = ({ unit_price, qty, agreed_price }) => {
  if (agreed_price == null) return null;
  const threshold = agreed_price * (1 + OVERCHARGE_MARKUP);
  if (unit_price <= threshold) return { overcharge: false, amount: 0 };
  return { overcharge: true, amount: Number(((unit_price - agreed_price) * qty).toFixed(2)) };
};

module.exports = { auditLine, OVERCHARGE_MARKUP };
