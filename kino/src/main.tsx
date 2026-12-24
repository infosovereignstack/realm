import { createRoot } from 'react-dom/client';

import { App } from './Kino';
import './kino.css';

const dark = window.matchMedia('(prefers-color-scheme: dark)');
// Realm says which it's in (#theme=dark); a browser goes by its own setting
const asked = new URLSearchParams(location.hash.slice(1)).get('theme');
if (asked) sessionStorage.setItem('theme', asked);
const told = sessionStorage.getItem('theme');
if (told) document.documentElement.classList.add('in-realm');
const theme = () =>
  document.documentElement.classList.toggle('dark', told ? told === 'dark' : dark.matches);
theme();
dark.addEventListener('change', theme);

createRoot(document.getElementById('root')!).render(<App />);
