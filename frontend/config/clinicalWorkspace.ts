export const CLINICAL_WORKSPACE_API = 'https://development-backend-development-a4a4.up.railway.app';

export function checkClinicalWorkspace({
  env,
  hosted,
  productionTarget,
}: {
  env: Record<string, string>;
  hosted: boolean;
  productionTarget: boolean;
}) {
  if (env.VITE_CLINICAL_WORKSPACE !== 'true') return false;

  if (env.VITE_CLINICAL_DESIGN_PREVIEW === 'true') {
    throw new Error('Scegli una sola variante di ClinicOS per build.');
  }
  if (productionTarget || (hosted && env.VITE_CLINICOS_WEB_MCP === 'true')) {
    throw new Error('La nuova interfaccia è riservata al collaudo isolato.');
  }

  const configured = env.VITE_API_URL?.trim().replace(/\/$/, '');
  const isolated = configured === CLINICAL_WORKSPACE_API;
  const local =
    !hosted && /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d{1,5}$/.test(configured ?? '');
  if (!isolated && !local) {
    throw new Error(
      'Imposta VITE_API_URL sul backend isolato prima di avviare la nuova interfaccia.',
    );
  }
  return true;
}
