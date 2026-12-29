import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getLocalSetups, saveLocalSetup, deleteLocalSetup } from './localSetups';

describe('local setups', () => {
  let original;
  let store;

  beforeEach(() => {
    original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    store = {};
    const fake = {
      getItem: (k) => store[k] ?? null,
      setItem: (k, v) => { store[k] = String(v); },
    };
    Object.defineProperty(globalThis, 'localStorage', { value: fake, configurable: true, writable: true });
  });

  afterEach(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });

  it('starts empty and survives corrupt data', () => {
    expect(getLocalSetups()).toEqual([]);
    store.saved_setups = '{not json';
    expect(getLocalSetups()).toEqual([]);
    store.saved_setups = '{"a":1}';
    expect(getLocalSetups()).toEqual([]);
  });

  it('saves newest first and keeps the fields', () => {
    saveLocalSetup({ name: 'A', current_price: 100, risk_free_rate: 0, is_call: false });
    saveLocalSetup({ name: 'B', current_price: 200 });
    const [b, a] = getLocalSetups();
    expect(b.name).toBe('B');
    expect(a).toEqual({ name: 'A', current_price: 100, risk_free_rate: 0, is_call: false, id: 'local-A', local: true });
  });

  it('replaces a setup with the same name', () => {
    saveLocalSetup({ name: 'A', current_price: 100 });
    saveLocalSetup({ name: 'A', current_price: 150 });
    expect(getLocalSetups()).toHaveLength(1);
    expect(getLocalSetups()[0].current_price).toBe(150);
  });

  it('deletes only the named setup', () => {
    saveLocalSetup({ name: 'A' });
    saveLocalSetup({ name: 'B' });
    deleteLocalSetup('A');
    expect(getLocalSetups().map((s) => s.name)).toEqual(['B']);
  });

  it('reports a refused save instead of hiding it', () => {
    globalThis.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    expect(() => saveLocalSetup({ name: 'A' })).toThrow('QuotaExceededError');
  });
});
