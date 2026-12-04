// backend/agents/restockLogic.js
// Pure decision logic for the Restock Agent — no DB, no network. Plain code
// decides every number; the agent (restock.js) only asks Haiku to phrase
// the one-sentence reason afterward.
const LOW_THRESHOLD = 7;      // days of cover below this needs restocking
const SURPLUS_THRESHOLD = 21; // another store needs more than this to donate via transfer
const TARGET_DAYS = 21;       // restock (order or transfer) brings a store up to this many days of cover

const daysOfCover = (onHand, sold30d) => {
  const avgDaily = sold30d / 30;
  if (avgDaily <= 0) return Infinity; // no recent sales velocity to judge urgency by
  return onHand / avgDaily;
};

// otherStores: [{ store, daysOfCover, onHand, avgDaily }] — same SKU, other outlets.
// cheapestSupplier: { supplierId, supplierName, agreedPrice } | null
const decideAction = ({ daysOfCover: dc, otherStores = [], cheapestSupplier }) => {
  if (dc >= LOW_THRESHOLD) return { action: "none" };

  const donors = otherStores
    .filter(s => s.daysOfCover > SURPLUS_THRESHOLD)
    .sort((a, b) => b.daysOfCover - a.daysOfCover);

  if (donors.length) return { action: "transfer", fromStore: donors[0].store, donor: donors[0] };
  if (cheapestSupplier) return { action: "order", supplier: cheapestSupplier };
  return { action: "none", reason: "below threshold, but no transfer source and no supplier price on file" };
};

// How many units to move/order to bring a store up to TARGET_DAYS of cover.
const calcRestockQty = (avgDaily, onHand, targetDays = TARGET_DAYS) =>
  Math.max(1, Math.ceil(avgDaily * targetDays - onHand));

// How many units a donor store can actually spare while keeping itself
// above SURPLUS_THRESHOLD days of cover.
const calcSpareQty = (donorAvgDaily, donorOnHand, keepDays = SURPLUS_THRESHOLD) =>
  Math.max(0, donorOnHand - Math.ceil(donorAvgDaily * keepDays));

module.exports = {
  daysOfCover, decideAction, calcRestockQty, calcSpareQty,
  LOW_THRESHOLD, SURPLUS_THRESHOLD, TARGET_DAYS,
};
