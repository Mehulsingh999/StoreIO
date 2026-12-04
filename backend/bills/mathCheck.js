// backend/bills/mathCheck.js
// Pure arithmetic validation of a bill's extracted numbers. No network, no DB.
const TOLERANCE = 0.02;

const close = (a, b) => Math.abs(a - b) <= TOLERANCE;

// bill: { lines: [{qty, unit_price, line_total}], subtotal, tax, total }
const checkMath = (bill) => {
  const lineFailures = (bill.lines || [])
    .map((line, i) => ({ index: i, ok: close(line.qty * line.unit_price, line.line_total) }))
    .filter(l => !l.ok)
    .map(l => l.index);

  const linesSum = (bill.lines || []).reduce((s, l) => s + l.line_total, 0);
  const subtotalOk = close(linesSum, bill.subtotal);
  const totalOk = close((bill.subtotal ?? 0) + (bill.tax ?? 0), bill.total);

  return {
    pass: lineFailures.length === 0 && subtotalOk && totalOk,
    lineFailures,
    subtotalOk,
    totalOk,
  };
};

module.exports = { checkMath, TOLERANCE };
