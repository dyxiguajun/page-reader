// Only these preference enums/booleans are allowed to persist. No page text,
// URLs, IDs, credentials, preview, or chunk data can enter the storage payload.
export const PREFERENCES_KEY = 'preferencesV1';

export function normalizePreferences(value = {}) {
  value = value && typeof value === 'object' ? value : {};
  return {
    mode: value.mode === 'privacy' ? 'privacy' : 'full',
    scope: value.scope === 'page' ? 'page' : 'main',
    translation: value.translation === 'visible' ? 'visible' : 'original',
    ...Object.fromEntries(['email', 'phone', 'address'].map(key => [key, typeof value[key] === 'boolean' ? value[key] : true])),
    // Preserve the opt-out for existing installations under the renamed rule.
    personalId: typeof value.personalId === 'boolean' ? value.personalId : typeof value.studentId === 'boolean' ? value.studentId : true
  };
}

export async function loadPreferences(storage = globalThis.chrome?.storage?.local) {
  if (!storage) return { preferences: normalizePreferences(), saved: false };
  try {
    if (storage.setAccessLevel) await storage.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
    const result = await storage.get(PREFERENCES_KEY);
    return { preferences: normalizePreferences(result[PREFERENCES_KEY]), saved: true };
  } catch { return { preferences: normalizePreferences(), saved: false }; }
}

export async function savePreferences(value, storage = globalThis.chrome?.storage?.local) {
  if (!storage) return false;
  try {
    await storage.set({ [PREFERENCES_KEY]: normalizePreferences(value) });
    return true;
  } catch { return false; }
}
