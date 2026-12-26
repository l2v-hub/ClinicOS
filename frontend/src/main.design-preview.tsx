import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import ClinicalDesignPreview from './design-preview/ClinicalDesignPreview';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ClinicalDesignPreview />
  </StrictMode>,
);
