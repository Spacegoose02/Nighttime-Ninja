import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AppProvider } from './state.tsx';
import { App } from './App.tsx';
import { DialogProvider } from './components/Dialog.tsx';
import { ScrollMemory } from './components/ScrollMemory.tsx';
import './styles.css';
import { applyDevicePrefs } from './devicePrefs.ts';
import { rememberShare } from './share.ts';

applyDevicePrefs();
// A recipe shared from the phone's Share menu: hold on to it in case sign-in comes first.
rememberShare(location.pathname, location.search);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ScrollMemory />
      <DialogProvider>
        <AppProvider>
          <App />
        </AppProvider>
      </DialogProvider>
    </BrowserRouter>
  </StrictMode>,
);

// Installable app and offline shopping list. Browsers only allow this on https (or localhost).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js'); });
}
