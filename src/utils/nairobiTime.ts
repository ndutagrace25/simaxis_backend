// Day, month and year boundaries in Kenya time, whatever timezone the server
// runs in. Kenya is UTC+3 all year (no daylight saving).
export const NAIROBI_TZ = "Africa/Nairobi";
const OFFSET_MS = 3 * 60 * 60 * 1000;

// The moment a day starts in Nairobi. Month is 1-based; overflowing values
// roll over (month 13 = January of the next year).
export const nairobiDayStart = (year: number, month = 1, day = 1): Date =>
  new Date(Date.UTC(year, month - 1, day) - OFFSET_MS);

// The calendar year and (1-based) month in Nairobi at a given moment.
export const nairobiYearMonth = (date: Date = new Date()) => {
  const shifted = new Date(date.getTime() + OFFSET_MS);
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1 };
};

// Start of a YYYY-MM-DD day in Nairobi, optionally some days later.
export const nairobiDateStart = (date: string, addDays = 0): Date => {
  const [year, month, day] = date.split("-").map(Number);
  return nairobiDayStart(year, month, day + addDays);
};

// A moment as a Nairobi timestamp, e.g. 2026-12-31T18:00:00+03:00
export const nairobiTimestamp = (date: Date = new Date()): string =>
  `${new Date(date.getTime() + OFFSET_MS).toISOString().slice(0, 19)}+03:00`;

// The Nairobi calendar date (YYYY-MM-DD) at a given moment.
export const nairobiDate = (date: Date = new Date()): string =>
  nairobiTimestamp(date).slice(0, 10);
