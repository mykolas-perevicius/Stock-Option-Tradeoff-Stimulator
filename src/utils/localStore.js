/**
 * Lists of items kept in this browser's localStorage.
 *
 * Every item has its own key (`<prefix><id>`), so saving one never rewrites
 * another: two tabs can save at the same moment, and an entry that can't be
 * read is left where it is instead of being replaced.
 *
 * @param {string} prefix - Start of every key, e.g. 'setup:'
 * @param {(value: object) => boolean} isValid - Rejects entries the app can't use
 */
export function createLocalStore(prefix, isValid = () => true) {
  const listeners = new Set();
  const notify = () => listeners.forEach((listener) => listener());

  const keys = () => {
    const found = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(prefix)) found.push(key);
    }
    return found;
  };

  const parse = (key) => {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      const usable = value && typeof value === 'object' && !Array.isArray(value) && isValid(value);
      return usable ? value : null;
    } catch {
      return null;
    }
  };

  return {
    /**
     * Newest first. `unreadable` counts entries that were skipped.
     * @returns {{items: Array<{id: string}>, unreadable: number}}
     */
    list() {
      let found;
      try {
        found = keys();
      } catch {
        return { items: [], unreadable: 0 }; // storage is blocked in this browser
      }
      const items = [];
      let unreadable = 0;
      for (const key of found) {
        const value = parse(key);
        // The id comes from the key, so a damaged entry can't point elsewhere.
        if (value) items.push({ ...value, id: key.slice(prefix.length) });
        else unreadable++;
      }
      items.sort((a, b) => (Number(b.savedAt) || 0) - (Number(a.savedAt) || 0));
      return { items, unreadable };
    },

    /** Throws if the browser refuses, e.g. when storage is full or blocked. */
    save(id, value) {
      localStorage.setItem(prefix + id, JSON.stringify({ savedAt: Date.now(), ...value }));
      notify();
    },

    remove(id) {
      localStorage.removeItem(prefix + id);
      notify();
    },

    /** Calls back after any change, here or in another tab. Returns a cleanup. */
    subscribe(listener) {
      const onStorage = (event) => {
        // The key is null when the whole storage was cleared.
        if (event.key === null || event.key.startsWith(prefix)) listener();
      };
      listeners.add(listener);
      window.addEventListener('storage', onStorage);
      return () => {
        listeners.delete(listener);
        window.removeEventListener('storage', onStorage);
      };
    },
  };
}
