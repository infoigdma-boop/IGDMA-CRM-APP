import React, { createContext, useContext, useEffect, useState } from 'react';
import { CURRENCY_SYMBOLS, type Currency } from '../types/crm';
import { syncAndroidSystemBars } from '../utils/androidBridge';

type ThemeMode = 'light' | 'dark';

interface ThemeContextValue {
  theme: ThemeMode;
  toggleTheme: () => void;
  setTheme: (mode: ThemeMode) => void;
  defaultCurrency: Currency;
  setDefaultCurrency: (c: Currency) => void;
  formatMoney: (amount: number, currency?: Currency) => string;
  formatDate: (value: unknown) => string;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

const STORAGE_KEY = 'igdma_theme_mode';
const CURRENCY_KEY = 'igdma_default_currency';

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // ignore storage errors
    }
    return 'light';
  });

  const [defaultCurrency, setCurrencyState] = useState<Currency>(() => {
    try {
      const saved = localStorage.getItem(CURRENCY_KEY) as Currency | null;
      if (saved && saved in CURRENCY_SYMBOLS) return saved;
    } catch {
      // ignore
    }
    return 'USD';
  });

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    syncAndroidSystemBars(theme === 'dark');
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const setTheme = (mode: ThemeMode) => setThemeState(mode);
  const toggleTheme = () => setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'));

  const setDefaultCurrency = (c: Currency) => {
    setCurrencyState(c);
    try {
      localStorage.setItem(CURRENCY_KEY, c);
    } catch {
      // ignore
    }
  };

  const formatMoney = (amount: number, currency: Currency = defaultCurrency): string => {
    const sym = CURRENCY_SYMBOLS[currency] || '$';
    const num = Number.isFinite(amount) ? amount : 0;
    const formatted = Math.abs(num).toLocaleString('en-US', {
      minimumFractionDigits: num % 1 !== 0 ? 2 : 0,
      maximumFractionDigits: 2,
    });
    return num < 0 ? `-${sym}${formatted}` : `${sym}${formatted}`;
  };

  const formatDate = (value: unknown): string => {
    if (!value) return '—';
    if (typeof value === 'string') {
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) return value;
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    }
    if (typeof value === 'object' && value !== null && 'toDate' in value) {
      const d = (value as { toDate: () => Date }).toDate();
      return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    }
    return '—';
  };

  return (
    <ThemeContext.Provider
      value={{
        theme,
        toggleTheme,
        setTheme,
        defaultCurrency,
        setDefaultCurrency,
        formatMoney,
        formatDate,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used inside ThemeProvider');
  return ctx;
}
