import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// Earlier builds registered a cache-first PWA service worker. An installed
// shortcut could keep showing an old UI even after the EXE was updated, which
// made new calculations look broken. Remove that legacy worker and its caches
// on every start; the app is served locally by the EXE, so caching is not needed.
try {
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.getRegistrations()
      .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
      .catch(() => undefined)
  }
  if ('caches' in window) {
    void caches.keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .catch(() => undefined)
  }
} catch {
  // Cache cleanup is best-effort and must never block the app.
}

// Instant migration to sanitize bloated storage from earlier versions (e.g. 9+ dispatches with nested alternatives)
try {
  const STORAGE_KEY = 'led-calculator-storage';
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw && (raw.includes('"alternativeBreakdowns"') || raw.length > 200000)) {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.state) {
      if (Array.isArray(parsed.state.sessionLog)) {
        parsed.state.sessionLog = parsed.state.sessionLog.map((entry: any) => {
          if (entry && entry.selectedOption && entry.selectedOption.alternativeBreakdowns) {
            const { alternativeBreakdowns: _alts, ...cleanOpt } = entry.selectedOption;
            return { ...entry, selectedOption: cleanOpt };
          }
          return entry;
        });
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(parsed));
      console.log('Successfully sanitized bloated localStorage sessionLog.');
    }
  }
} catch (err) {
  console.warn('Startup storage cleanup:', err);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
