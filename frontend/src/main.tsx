import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './print-forms.css';
import App from './App';
import './design-system/clinical-workspace.css';

if (import.meta.env.DEV && import.meta.env.VITE_CLINICOS_WEB_MCP === 'true') {
  void import('./lib/webMcp')
    .then(({ enableClinicalWebMcp }) => enableClinicalWebMcp())
    .catch(() => console.warn('Strumenti di collaudo Web MCP non disponibili.'));
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App clinicalWorkspace />
  </StrictMode>,
);
