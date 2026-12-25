import { createRoot } from 'react-dom/client';

import './theme';
import { App } from './Kino';
import './kino.css';

createRoot(document.getElementById('root')!).render(<App />);
