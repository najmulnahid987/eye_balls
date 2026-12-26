'use strict';

const dateUtils = (() => {
  function formatLocalDate(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
      throw new TypeError('Expected a valid Date');
    }

    const year = String(date.getFullYear()).padStart(4, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function parseLocalDate(dateKey) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
    if (!match) {
      throw new TypeError('Expected a date in YYYY-MM-DD format');
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(0);
    date.setFullYear(year, month - 1, day);
    date.setHours(12, 0, 0, 0);

    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
      throw new RangeError('Invalid calendar date');
    }

    return date;
  }

  function getLocalToday() {
    return formatLocalDate(new Date());
  }

  function addDays(dateKey, dayCount) {
    if (!Number.isInteger(dayCount)) {
      throw new TypeError('Expected an integer number of days');
    }

    const date = parseLocalDate(dateKey);
    date.setDate(date.getDate() + dayCount);
    return formatLocalDate(date);
  }

  function getMonday(dateKey) {
    const date = parseLocalDate(dateKey);
    date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
    return formatLocalDate(date);
  }

  function getWeekDates(dateKey) {
    const monday = getMonday(dateKey);
    return Array.from({ length: 7 }, (_, index) => addDays(monday, index));
  }

  function formatWeekday(dateKey) {
    return new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(parseLocalDate(dateKey));
  }

  function formatDayNumber(dateKey) {
    return new Intl.DateTimeFormat(undefined, { day: 'numeric' }).format(parseLocalDate(dateKey));
  }

  function formatFullDate(dateKey) {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    }).format(parseLocalDate(dateKey));
  }

  return Object.freeze({
    formatLocalDate,
    parseLocalDate,
    getLocalToday,
    addDays,
    getMonday,
    getWeekDates,
    formatWeekday,
    formatDayNumber,
    formatFullDate
  });
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = dateUtils;
} else {
  globalThis.productivityDateUtils = dateUtils;
}
