import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from './App';
import { initTheme } from './theme';
import { restorePrefs } from './prefs';
import './styles.css';

// Realm's settings first (kept in a file too), then light or dark:
// Android's setting, unless chosen in Settings
restorePrefs().finally(() => {
  initTheme();
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
});
