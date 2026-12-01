/**
 * Asia/Dhaka (UTC+6) date & month-boundary helpers.
 * Ensures consistent calendar dates and month boundaries regardless of host OS/server timezone.
 */
export const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;

/**
 * Returns the current { month, year, day, dateString } in Asia/Dhaka (UTC+6).
 */
export function getDhakaNow(now = new Date()) {
  const dhaka = new Date(now.getTime() + DHAKA_OFFSET_MS);
  const year = dhaka.getUTCFullYear();
  const month = dhaka.getUTCMonth() + 1;
  const day = dhaka.getUTCDate();
  const dateString = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { month, year, day, dateString };
}

/**
 * Resolves { month, year } from request query params, defaulting to current Asia/Dhaka month/year.
 */
export function resolveMonthYear(query = {}, now = new Date()) {
  const current = getDhakaNow(now);
  const month = query.month ? Number(query.month) : current.month;
  const year = query.year ? Number(query.year) : current.year;
  return { month, year };
}

/**
 * Returns { start, end } Date bounds for the given (month, year) in Asia/Dhaka (UTC+6).
 * Useful for querying timestamp fields like Payment.paidAt.
 */
export function getDhakaMonthRange(month, year) {
  return {
    start: new Date(Date.UTC(year, month - 1, 1) - DHAKA_OFFSET_MS),
    end: new Date(Date.UTC(year, month, 1) - DHAKA_OFFSET_MS),
  };
}

/**
 * Parses a date input ("YYYY-MM-DD", ISO timestamp, or Date) into { date, month, year }
 * where `date` is UTC midnight of that calendar date.
 */
export function parseCalendarDate(rawDate) {
  if (!rawDate) {
    const { dateString, month, year } = getDhakaNow();
    return { date: new Date(`${dateString}T00:00:00.000Z`), month, year };
  }
  if (typeof rawDate === 'string') {
    const trimmed = rawDate.trim();
    const dateOnlyMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
      const year = parseInt(dateOnlyMatch[1], 10);
      const month = parseInt(dateOnlyMatch[2], 10);
      const day = parseInt(dateOnlyMatch[3], 10);
      return {
        date: new Date(Date.UTC(year, month - 1, day)),
        month,
        year,
      };
    }
  }
  const d = new Date(rawDate);
  const dhaka = new Date(d.getTime() + DHAKA_OFFSET_MS);
  const year = dhaka.getUTCFullYear();
  const month = dhaka.getUTCMonth() + 1;
  const day = dhaka.getUTCDate();
  return {
    date: new Date(Date.UTC(year, month - 1, day)),
    month,
    year,
  };
}

/**
 * Normalizes a date input to UTC midnight of the calendar date.
 */
export function toUTCMidnight(dateInput) {
  return parseCalendarDate(dateInput).date;
}
