import { defineConfig, loadEnv } from 'vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import babel from '@rolldown/plugin-babel';
import { checkClinicalWorkspace, NEW_UI_BASE } from './config/clinicalWorkspace.ts';
import { pdfPreviewAssets } from './config/pdfPreviewAssets.ts';

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const comparisonBuild = process.env.CLINICOS_NEW_UI_BUILD === 'true';
  const designPreview = env.VITE_CLINICAL_DESIGN_PREVIEW === 'true';
  const clinicalWorkspace = checkClinicalWorkspace({
    env,
    comparisonBuild,
    hosted: command === 'build',
    productionTarget:
      process.env.VERCEL_ENV === 'production' || process.env.VERCEL_TARGET_ENV === 'production',
  });
  const entry = clinicalWorkspace
    ? '/src/main.clinical-workspace.tsx'
    : designPreview
      ? '/src/main.design-preview.tsx'
      : '/src/main.tsx';

  if (comparisonBuild && !clinicalWorkspace)
    throw new Error('Build NewUI senza il relativo frontend.');

  return {
    base: comparisonBuild ? NEW_UI_BASE : '/',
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
