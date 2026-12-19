import { applyTabletScale } from './lib/tabletScale';
import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './print-forms.css';
import App from './App.tsx';

const previewMode = import.meta.env.VITE_CLINICAL_DESIGN_PREVIEW === 'true';
const ClinicalDesignPreview = lazy(() => import('./design-preview/ClinicalDesignPreview'));

// Prima di disegnare: sui tablet l'interfaccia parte al 90% (vedi lib/tabletScale.ts).
if (!previewMode) applyTabletScale();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {previewMode ? (
      <Suspense fallback={<p>Caricamento…</p>}>
        <ClinicalDesignPreview />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
