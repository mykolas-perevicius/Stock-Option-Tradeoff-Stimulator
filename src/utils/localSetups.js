/**
 * Saved setups kept in this browser, so that saving works without an account.
 * Entries have the same fields as user_simulations rows, plus `local: true`.
 */
const STORAGE_KEY = 'saved_setups';

export function getLocalSetups() {
  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return Array.isArray(stored) ? stored : [];
  } catch {
    return [];
  }
}

/**
 * Save a setup, replacing any with the same name. Newest first.
 * Throws if the browser refuses, e.g. when storage is full or blocked.
 */
export function saveLocalSetup(setup) {
  const others = getLocalSetups().filter((s) => s.name !== setup.name);
  const entry = { ...setup, id: `local-${setup.name}`, local: true };
  localStorage.setItem(STORAGE_KEY, JSON.stringify([entry, ...others]));
}

export function deleteLocalSetup(name) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(getLocalSetups().filter((s) => s.name !== name)));
}
