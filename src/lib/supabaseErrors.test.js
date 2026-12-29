import { describe, it, expect } from 'vitest';
import { withTimeout, isUnreachable, authErrorMessage, setupErrorMessage } from './supabaseErrors';

const authError = (name, message, status) => Object.assign(new Error(message), { name, status });

describe('withTimeout', () => {
  it('passes results and errors through', async () => {
    expect(await withTimeout(Promise.resolve(42), 1000)).toBe(42);
    await expect(withTimeout(Promise.reject(new Error('nope')), 1000)).rejects.toThrow('nope');
  });

  it('gives up on a promise that never settles', async () => {
    const err = await withTimeout(new Promise(() => {}), 5).catch((e) => e);
    expect(isUnreachable(err)).toBe(true);
  });
});

describe('isUnreachable', () => {
  it('recognizes network failures from auth and database calls', () => {
    // supabase-js reports a 502 with the message "{}"
    expect(isUnreachable(authError('AuthRetryableFetchError', '{}', 502))).toBe(true);
    expect(isUnreachable(authError('AuthUnknownError', 'Unexpected token < in JSON'))).toBe(true);
    expect(isUnreachable(authError('AuthApiError', 'Project paused', 540))).toBe(true);
    // Chrome, Firefox and Safari wording, then our own request timeout
    expect(isUnreachable({ message: 'TypeError: Failed to fetch' })).toBe(true);
    expect(isUnreachable({ message: 'TypeError: NetworkError when attempting to fetch resource.' })).toBe(true);
    expect(isUnreachable({ message: 'TypeError: Load failed' })).toBe(true);
    expect(isUnreachable({ message: 'TimeoutError: signal timed out' })).toBe(true);
  });

  it('leaves real answers from the service alone', () => {
    expect(isUnreachable(authError('AuthApiError', 'Invalid login credentials', 400))).toBe(false);
    expect(isUnreachable({ message: 'permission denied', code: '42501' })).toBe(false);
    expect(isUnreachable(undefined)).toBe(false);
  });
});

describe('messages', () => {
  it('replaces network errors but keeps useful sign-in errors', () => {
    expect(authErrorMessage(authError('AuthRetryableFetchError', 'Failed to fetch', 0))).toMatch(/unavailable right now/);
    expect(authErrorMessage(authError('AuthApiError', 'Invalid login credentials', 400))).toBe('Invalid login credentials');
    expect(authErrorMessage(undefined)).toMatch(/try again/);
  });

  it('never shows a raw database error', () => {
    expect(setupErrorMessage({ message: 'TypeError: Failed to fetch' }, 'fallback')).toMatch(/unavailable right now/);
    expect(setupErrorMessage({ message: 'relation "x" does not exist' }, 'fallback')).toBe('fallback');
  });
});
