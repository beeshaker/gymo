import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { persistStorage, trackVisualViewport } from './ios';
import './styles.css';

registerSW({ immediate: true });
trackVisualViewport();
void persistStorage();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
