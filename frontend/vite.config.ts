import { defineConfig, loadEnv } from 'vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import { pdfPreviewAssets } from './config/pdfPreviewAssets.ts';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const designPreview = env.VITE_CLINICAL_DESIGN_PREVIEW === 'true';

  return {
    plugins: [
      {
        name: 'clinical-design-preview-entry',
        transformIndexHtml: {
          order: 'pre',
          handler: (html) =>
            designPreview ? html.replace('/src/main.tsx', '/src/main.design-preview.tsx') : html,
        },
      },
      react(),
      babel({ presets: [reactCompilerPreset()] }),
      ...(designPreview ? [] : [pdfPreviewAssets()]),
    ],
  };
});
