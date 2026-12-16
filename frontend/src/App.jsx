// src/App.jsx
import { useState } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { ThemeProvider } from "./design/ThemeContext";
import { AppProvider } from "./contexts/AppContext";
import AppLayout from "./layout/AppLayout";
import LoginPage from "./pages/LoginPage";
import TodayPage from "./pages/TodayPage";
import BillsPage from "./pages/BillsPage";
import BillDetailPage from "./pages/BillDetailPage";
import ApprovalsPage from "./pages/ApprovalsPage";
import InventoryPage from "./pages/InventoryPage";
import SuppliersPage from "./pages/SuppliersPage";
import AskStoreIOPage from "./pages/AskStoreIOPage";
import SettingsPage from "./pages/SettingsPage";
import AnalyticsPage from "./pages/AnalyticsPage";

export default function App() {
  const [user, setUser] = useState(() => {
    try { return JSON.parse(localStorage.getItem("user")); } catch { return null; }
  });

  const logout = () => {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    setUser(null);
  };

  return (
    <ThemeProvider>
      {!user ? (
        <LoginPage onLogin={setUser} />
      ) : (
        <BrowserRouter>
          <AppProvider>
            <Routes>
              <Route element={<AppLayout user={user} onLogout={logout} />}>
                <Route path="/" element={<TodayPage />} />
                <Route path="/bills" element={<BillsPage />} />
                <Route path="/bills/:id" element={<BillDetailPage />} />
                <Route path="/approvals" element={<ApprovalsPage />} />
                <Route path="/inventory" element={<InventoryPage />} />
                <Route path="/suppliers" element={<SuppliersPage />} />
                <Route path="/chat" element={<AskStoreIOPage />} />
                <Route path="/analytics" element={<AnalyticsPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/" />} />
              </Route>
            </Routes>
          </AppProvider>
        </BrowserRouter>
      )}
    </ThemeProvider>
  );
}
