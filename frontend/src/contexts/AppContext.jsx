// src/contexts/AppContext.jsx
import { createContext, useContext, useState, useEffect, useCallback } from "react";
import { api } from "../api";

const AppContext = createContext(null);

export const AppProvider = ({ children }) => {
  const [outlets, setOutlets] = useState([]);
  const [selectedOutlet, setSelectedOutlet] = useState(() => {
    const saved = localStorage.getItem("selectedOutlet");
    return saved ? Number(saved) : null;
  });

  const refreshOutlets = useCallback(() => {
    api.getOutlets().then(d => Array.isArray(d) && setOutlets(d));
  }, []);

  useEffect(() => { refreshOutlets(); }, [refreshOutlets]);

  useEffect(() => {
    if (selectedOutlet) localStorage.setItem("selectedOutlet", String(selectedOutlet));
    else localStorage.removeItem("selectedOutlet");
  }, [selectedOutlet]);

  return (
    <AppContext.Provider value={{ outlets, refreshOutlets, selectedOutlet, setSelectedOutlet }}>
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => useContext(AppContext);
