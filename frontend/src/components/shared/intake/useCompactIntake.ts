import { useSyncExternalStore } from 'react';

// Include landscape tablets with a wide touch viewport while leaving large desktop layouts intact.
const query = '(max-width: 1180px), (pointer: coarse) and (max-width: 1440px)';

function subscribe(onChange: () => void) {
  const media = window.matchMedia?.(query);
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}

const snapshot = () => window.matchMedia?.(query).matches ?? false;

export function useCompactIntake() {
  return useSyncExternalStore(subscribe, snapshot, () => false);
}
