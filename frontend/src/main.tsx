import { applyTabletScale } from './lib/tabletScale';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './print-forms.css';
import App from './App.tsx';

const labMode =
  import.meta.env.VITE_PATIENT_UX_LAB === 'true' && window.location.hash === '#/new-ui';
const PatientLab = lazy(() => import('./patient-lab/PatientLab'));

// Prima di disegnare: sui tablet l'interfaccia parte al 90% (vedi lib/tabletScale.ts).
if (!labMode) applyTabletScale();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {labMode ? (
      <Suspense fallback={<p>Caricamento…</p>}>
        <PatientLab />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
