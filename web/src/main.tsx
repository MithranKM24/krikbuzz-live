import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './style.css';

createRoot(document.getElementById('root')!).render(<App />);

// Only the built app has one. Without it everything works except opening the page offline.
if (import.meta.env.PROD) navigator.serviceWorker?.register('/sw.js').catch(() => {});
