import { defineConfig, loadEnv } from 'vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import { checkClinicalWorkspace } from './config/clinicalWorkspace.ts';
import { pdfPreviewAssets } from './config/pdfPreviewAssets.ts';

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const designPreview = env.VITE_CLINICAL_DESIGN_PREVIEW === 'true';
  const clinicalWorkspace = checkClinicalWorkspace({
    env,
    hosted: command === 'build',
    productionTarget:
      process.env.VERCEL_ENV === 'production' || process.env.VERCEL_TARGET_ENV === 'production',
  });
  const entry = clinicalWorkspace
    ? '/src/main.clinical-workspace.tsx'
    : designPreview
      ? '/src/main.design-preview.tsx'
      : '/src/main.tsx';

  return {
    plugins: [
      {
        name: 'clinicos-frontend-entry',
        transformIndexHtml: {
          order: 'pre',
          handler: (html) => html.replace('/src/main.tsx', entry),
        },
      },
      react(),
      babel({ presets: [reactCompilerPreset()] }),
      ...(designPreview ? [] : [pdfPreviewAssets()]),
    ],
  };
});
