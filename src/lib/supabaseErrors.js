/**
 * Helpers for when Supabase is slow, paused or offline. The simulator doesn't
 * need it, so an outage should only ever cost people sign-in and saved setups.
 */

/**
 * Reject if a promise hasn't settled in time.
 */
export function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * True when a request failed because the service couldn't be reached, rather
 * than because it answered with something like "Invalid login credentials".
 */
export function isUnreachable(err) {
  if (!err) return false;
  // What supabase-js throws for network failures and unreadable responses.
  if (err.name === 'AuthRetryableFetchError' || err.name === 'AuthUnknownError') return true;
  if (err.status === 0 || err.status >= 500) return true;
  // Database errors carry no status, only the browser's own wording.
  return /failed to fetch|fetch failed|networkerror|load failed|timed? ?out|aborted/i.test(err.message || '');
}

export function authErrorMessage(err) {
  if (isUnreachable(err)) {
    return 'Accounts are unavailable right now. The simulator works without one.';
  }
  return err?.message || 'Something went wrong. Please try again.';
}

/**
 * Database errors are never shown as they are: they can be SQL or raw HTML.
 */
export function setupErrorMessage(err, fallback) {
  return isUnreachable(err) ? 'Saved setups are unavailable right now.' : fallback;
}
