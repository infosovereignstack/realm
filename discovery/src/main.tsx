import { createRoot } from 'react-dom/client';

import './theme';
import { App } from './Discovery';
import './discovery.css';

createRoot(document.getElementById('root')!).render(<App />);
