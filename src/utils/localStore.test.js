import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createLocalStore } from './localStore';
import { setupStore, toLocalSetups, saveLocalSetup, deleteLocalSetup } from './localSetups';

// One Map stands for the browser's storage, which all tabs share.
let data;
let original;

beforeEach(() => {
  original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  data = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      get length() { return data.size; },
      key: (i) => [...data.keys()][i] ?? null,
      getItem: (k) => data.get(k) ?? null,
      setItem: (k, v) => { data.set(k, String(v)); },
      removeItem: (k) => { data.delete(k); },
    },
  });
});

afterEach(() => {
  if (original) Object.defineProperty(globalThis, 'localStorage', original);
  else delete globalThis.localStorage;
});

describe('local store', () => {
  it('lists newest first and ignores other keys', () => {
    const store = createLocalStore('x:');
    data.set('stock_api_keys', '{}');
    store.save('a', { savedAt: 1 });
    store.save('b', { savedAt: 2 });
    expect(store.list().items.map((i) => i.id)).toEqual(['b', 'a']);
  });

  it('keeps both items when two tabs save without seeing each other', () => {
    const tab1 = createLocalStore('x:');
    const tab2 = createLocalStore('x:');
    // Both have read the empty list before either one saves.
    tab1.list();
    tab2.list();
    tab1.save('a', {});
    tab2.save('b', {});
    expect(tab1.list().items).toHaveLength(2);
  });

  it('never rewrites a key other than the one being saved', () => {
    const store = createLocalStore('x:');
    store.save('a', { n: 1 });
    const written = [];
    localStorage.setItem = (k, v) => { written.push(k); data.set(k, v); };
    store.save('b', { n: 2 });
    expect(written).toEqual(['x:b']);
  });

  it('skips and counts unreadable entries, and leaves them in place', () => {
    const store = createLocalStore('x:', (v) => v.n > 0);
    const damaged = { 'x:json': '{not json', 'x:null': 'null', 'x:text': '"hi"', 'x:list': '[1]', 'x:wrong': '{"n":0}' };
    for (const [k, v] of Object.entries(damaged)) data.set(k, v);
    store.save('ok', { n: 1 });
    store.save('gone', { n: 1 });
    store.remove('gone');
    expect(store.list().items.map((i) => i.id)).toEqual(['ok']);
    expect(store.list().unreadable).toBe(5);
    for (const [k, v] of Object.entries(damaged)) expect(data.get(k)).toBe(v);
  });

  it('reads as empty when storage is blocked, but reports a failed save', () => {
    const blocked = () => { throw new Error('SecurityError'); };
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: blocked });
    const store = createLocalStore('x:');
    expect(store.list()).toEqual({ items: [], unreadable: 0 });
    expect(() => store.save('a', {})).toThrow('SecurityError');
  });

  it('tells listeners about changes here and in other tabs', () => {
    const originalWindow = globalThis.window;
    const handlers = new Set();
    globalThis.window = {
      addEventListener: (_type, fn) => handlers.add(fn),
      removeEventListener: (_type, fn) => handlers.delete(fn),
    };
    try {
      const store = createLocalStore('x:');
      let calls = 0;
      const stop = store.subscribe(() => { calls++; });
      store.save('a', {});
      store.remove('a');
      expect(calls).toBe(2);
      const otherTab = (key) => handlers.forEach((fn) => fn({ key }));
      otherTab('x:b');
      otherTab(null);
      otherTab('unrelated');
      expect(calls).toBe(4);
      stop();
      store.save('c', {});
      expect(calls).toBe(4);
      expect(handlers.size).toBe(0);
    } finally {
      globalThis.window = originalWindow;
    }
  });
});

describe('local setups', () => {
  const listed = () => toLocalSetups(setupStore.list().items);

  it('keeps the fields, zeros included', () => {
    saveLocalSetup({ name: 'A', current_price: 100, risk_free_rate: 0, is_call: false });
    const [a] = listed();
    expect(a.name).toBe('A');
    expect(a.risk_free_rate).toBe(0);
    expect(a.is_call).toBe(false);
  });

  it('replaces a setup with the same name and deletes only the named one', () => {
    saveLocalSetup({ name: 'A', current_price: 100 });
    saveLocalSetup({ name: 'A', current_price: 150 });
    saveLocalSetup({ name: 'B' });
    expect(listed()).toHaveLength(2);
    expect(listed().find((s) => s.name === 'A').current_price).toBe(150);
    deleteLocalSetup('A');
    expect(listed().map((s) => s.name)).toEqual(['B']);
  });

  it('marks every entry as local, whatever storage says', () => {
    // Without the flag, deleting it would delete the account setup of that name.
    data.set('setup:A', '{"name":"A"}');
    data.set('setup:B', '{"name":"B","local":false,"id":"some-account-row"}');
    expect(listed().every((s) => s.local === true)).toBe(true);
    expect(listed().map((s) => s.id).sort()).toEqual(['local-A', 'local-B']);
  });
});
