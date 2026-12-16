// src/api/index.js
const getToken = () => localStorage.getItem("token");
// Set VITE_API_URL in Netlify environment variables to the Railway backend URL
const BASE = (import.meta.env.VITE_API_URL || "").replace(/\/$/, "");
if (import.meta.env.DEV) console.log("[api] BASE =", BASE || "(same-origin)");

// timeoutMs: if set, aborts the request after that long — fetch() otherwise
// hangs indefinitely on a silent network stall (no response, no error),
// which a caller with no try/catch would show as "stuck" forever.
const req = async (url, { timeoutMs, ...opts } = {}) => {
  const token = getToken();
  const controller = timeoutMs ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const r = await fetch(`${BASE}${url}`, {
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(opts.headers || {}),
      },
      ...opts,
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (r.status === 401) {
      localStorage.removeItem("token");
      localStorage.removeItem("user");
      window.location.reload();
      return {};
    }
    return await r.json();
  } finally {
    if (timer) clearTimeout(timer);
  }
};

export const api = {
  login: (username, password) =>
    req("/api/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }),
  getOutlets:     ()           => req("/api/catalog/outlets"),
  addOutlet:      (data)       => req("/api/catalog/outlets", { method: "POST", body: JSON.stringify(data) }),
  deleteOutlet:   (id)         => req(`/api/catalog/outlets/${id}`, { method: "DELETE" }),
  getCategories:  (outlet_id)  => req(`/api/catalog/categories${outlet_id ? `?outlet_id=${outlet_id}` : ""}`),
  addCategory:    (data)       => req("/api/catalog/categories", { method: "POST", body: JSON.stringify(data) }),
  deleteCategory: (id)         => req(`/api/catalog/categories/${id}`, { method: "DELETE" }),
  getProducts:    (params = {}) => req(`/api/catalog/products?${new URLSearchParams(params)}`),
  addProduct:     (data)       => req("/api/catalog/products", { method: "POST", body: JSON.stringify(data) }),
  updateProduct:  (id, data)   => req(`/api/catalog/products/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteProduct:  (id)         => req(`/api/catalog/products/${id}`, { method: "DELETE" }),
  getInventory:   (outlet_id)  => req(`/api/inventory${outlet_id ? `?outlet_id=${outlet_id}` : ""}`),
  getAlerts:      ()           => req("/api/inventory/alerts"),
  updateQty:      (pid, oid, data) => req(`/api/inventory/${pid}/${oid}`, { method: "PUT", body: JSON.stringify(data) }),
  getLog:         ()           => req("/api/inventory/log"),
  getInventoryOverview: (outlet_id) => req(`/api/inventory/overview${outlet_id ? `?outlet_id=${outlet_id}` : ""}`),
  importExcel: (file) => {
    const fd = new FormData();
    fd.append("file", file);
    return fetch(`${BASE}/api/import/excel`, {
      method: "POST",
      headers: { Authorization: `Bearer ${getToken()}` },
      body: fd,
    }).then(r => r.json());
  },
  chat: (messages) => req("/api/chat", { method: "POST", body: JSON.stringify({ messages }), timeoutMs: 60000 }),
  downloadTemplate: () =>
    fetch(`${BASE}/api/import/template`, {
      headers: { Authorization: `Bearer ${getToken()}` },
    }).then(r => r.blob()),

  // Approvals
  getApprovals:   (status)    => req(`/api/approvals${status ? `?status=${status}` : ""}`),
  approveApproval:(id)        => req(`/api/approvals/${id}/approve`, { method: "POST" }),
  rejectApproval: (id)        => req(`/api/approvals/${id}/reject`, { method: "POST" }),
  getCreditEmail: (id)        => req(`/api/approvals/${id}/credit-email`),

  // Bills
  getBills:  ()               => req("/api/bills"),
  getBill:   (id)             => req(`/api/bills/${id}`),
  getBillImageBlob: (id) =>
    fetch(`${BASE}/api/bills/${id}/image`, { headers: { Authorization: `Bearer ${getToken()}` } }).then(r => r.blob()),
  uploadBill: (file, storeId) => {
    const fd = new FormData();
    fd.append("file", file);
    fd.append("store_id", storeId);
    return fetch(`${BASE}/api/bills`, {
      method: "POST",
      headers: { Authorization: `Bearer ${getToken()}` },
      body: fd,
    }).then(r => r.json());
  },

  // Suppliers
  getSuppliers: ()            => req("/api/suppliers"),
  getSupplier:  (id)          => req(`/api/suppliers/${id}`),
  addSupplier:  (data)        => req("/api/suppliers", { method: "POST", body: JSON.stringify(data) }),
  addSupplierPrice: (id, data) => req(`/api/suppliers/${id}/prices`, { method: "POST", body: JSON.stringify(data) }),

  // Insights / dashboard / usage
  getInsights:    (store_id)  => req(`/api/insights${store_id ? `?store_id=${store_id}` : ""}`),
  getToday:       ()          => req("/api/dashboard/today"),
  getUsageSummary:()          => req("/api/usage/summary"),

  // Agents
  runRestockAgent: () => req("/api/agents/restock/run", { method: "POST" }),
  runAnomalyAgent: () => req("/api/agents/anomaly/run", { method: "POST" }),

  // Sales CSV import (Prompt 6)
  previewSalesCsv: (file) => {
    const fd = new FormData();
    fd.append("file", file);
    return fetch(`${BASE}/api/import/sales/preview`, {
      method: "POST",
      headers: { Authorization: `Bearer ${getToken()}` },
      body: fd,
    }).then(r => r.json());
  },
  importSales: (file, mapping) => {
    const fd = new FormData();
    fd.append("file", file);
    if (mapping) fd.append("mapping", JSON.stringify(mapping));
    return fetch(`${BASE}/api/import/sales`, {
      method: "POST",
      headers: { Authorization: `Bearer ${getToken()}` },
      body: fd,
    }).then(r => r.json());
  },

  // Analytics
  getAnalyticsOverview: (outlet_id) => req(`/api/analytics/overview${outlet_id ? `?outlet_id=${outlet_id}` : ""}`),
  getForecast:          (outlet_id) => req(`/api/analytics/forecast${outlet_id ? `?outlet_id=${outlet_id}` : ""}`, { timeoutMs: 60000 }),
  getAnalyticsAlerts:   (outlet_id) => req(`/api/analytics/alerts${outlet_id ? `?outlet_id=${outlet_id}` : ""}`),
  askAnalytics:         (question)  => req("/api/analytics/ask", { method: "POST", body: JSON.stringify({ question }), timeoutMs: 120000 }),
  getWeeklyReview:      (outlet_id) => req("/api/analytics/review", { method: "POST", body: JSON.stringify({ outlet_id }), timeoutMs: 120000 }),

  // Demo data
  getDemoStatus: () => req("/api/demo/status"),
  loadDemoData:  () => req("/api/demo/load", { method: "POST" }),
  clearDemoData: () => req("/api/demo/clear", { method: "POST" }),
};