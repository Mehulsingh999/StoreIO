// backend/bills/visionRead.js
const RECORD_BILL_TOOL = {
  name: "record_bill",
  description: "Records the structured contents of a supplier bill or invoice exactly as printed on the page — every line item, with no rounding or correction.",
  input_schema: {
    type: "object",
    properties: {
      supplier: { type: "string", description: "Supplier/vendor name as printed, e.g. \"Acme Wholesale\"" },
      invoice_number: { type: "string", description: "Invoice/bill number as printed" },
      date: { type: "string", description: "Invoice date as printed, e.g. \"2026-05-01\"" },
      lines: {
        type: "array",
        description: "Every line item, top to bottom, exactly as printed.",
        items: {
          type: "object",
          properties: {
            description: { type: "string" },
            sku: { type: "string", description: "Printed SKU/item code, if one appears on the bill. Omit if none." },
            qty: { type: "number" },
            unit_price: { type: "number" },
            line_total: { type: "number" },
            printed_row: { type: "integer", description: "1-based row number, top to bottom, as printed on the bill" },
          },
          required: ["description", "qty", "unit_price", "line_total"],
        },
      },
      subtotal: { type: "number" },
      tax: { type: "number" },
      total: { type: "number" },
    },
    required: ["supplier", "lines", "subtotal", "tax", "total"],
  },
};

const callAnthropicVision = async (apiKey, { model, imageBuffer, mediaType }) => {
  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: 2000,
      tools: [RECORD_BILL_TOOL],
      tool_choice: { type: "tool", name: "record_bill" },
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: mediaType, data: imageBuffer.toString("base64") } },
          { type: "text", text: "Read this supplier bill/invoice and record it exactly as printed, including every line item. Do not correct arithmetic — record the printed numbers even if they look wrong." },
        ],
      }],
    }),
  });
  const data = await response.json();
  if (!response.ok || data.error) throw new Error(`Anthropic error: ${data.error?.message || JSON.stringify(data)}`);
  const toolUse = (data.content || []).find(b => b.type === "tool_use" && b.name === "record_bill");
  if (!toolUse) throw new Error("Model did not return a record_bill tool call");
  return { bill: toolUse.input, usage: data.usage };
};

module.exports = { callAnthropicVision, RECORD_BILL_TOOL };
