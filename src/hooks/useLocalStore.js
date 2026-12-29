import { useEffect, useState } from 'react';

/** A store's items, kept up to date with changes here and in other tabs. */
export function useLocalStore(store) {
  const [state, setState] = useState(() => store.list());

  useEffect(() => {
    const refresh = () => setState(store.list());
    refresh(); // something may have been saved before this subscribed
    return store.subscribe(refresh);
  }, [store]);

  return state;
}
