import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import App from './App';
import { Ship } from './ship';
import './styles.css';

// dark mode follows Android's setting
const media = window.matchMedia('(prefers-color-scheme: dark)');
const setDark = (dark: boolean) => document.documentElement.classList.toggle('dark', dark);
setDark(media.matches);
media.addEventListener('change', (e) => setDark(e.matches));
Ship.appearance().then((a) => setDark(a.dark)).catch(() => undefined);
Ship.addListener('appearance', (a) => setDark(a.dark));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
