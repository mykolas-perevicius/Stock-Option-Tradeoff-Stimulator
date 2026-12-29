// Calendar dates as 'YYYY-MM-DD' strings, which sort and compare as text.

const DAY_MS = 86_400_000;

// Swedish dates are written year-month-day.
const newYork = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** The date in New York, where the options expire, at a moment in time. */
export const marketDate = (time) => newYork.format(time);

/** The trading day of a price bar, whose date reads like '2026-12-28T00:00:00-05:00'. */
export const barDate = (bar) => String(bar.date).slice(0, 10);

export const addDays = (date, days) =>
  new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);

/** Calendar days from one date to another. */
export const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** 'Dec 28, 2026' */
export const formatDate = (date) =>
  new Date(date).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
