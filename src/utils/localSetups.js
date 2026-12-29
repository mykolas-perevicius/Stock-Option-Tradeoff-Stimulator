import { createLocalStore } from './localStore';

/**
 * Saved setups kept in this browser, so that saving works without an account.
 * Entries have the same fields as user_simulations rows.
 */
export const setupStore = createLocalStore('setup:', (s) =>
  typeof s.name === 'string'
  // Only the axis range is an object; React can't show one anywhere else.
  && Object.entries(s).every(([key, value]) => key === 'axis_settings' || typeof value !== 'object' || value === null));

/**
 * Turn stored entries into rows for the list. `local` is always set here and
 * not read from storage: it decides whether deleting touches the account.
 */
export function toLocalSetups(items) {
  return items.map((s) => ({ ...s, name: s.id, id: `local-${s.id}`, local: true }));
}

/** Save a setup, replacing any with the same name. */
export function saveLocalSetup(setup) {
  setupStore.save(setup.name, setup);
}

export function deleteLocalSetup(name) {
  setupStore.remove(name);
}
