// Local-time helpers: the app stores/display times in the machine's local timezone.
// new Date().toISOString() returns UTC which is hours behind local time (e.g. UTC+2),
// so never use it for user-facing dates.

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** 'YYYY-MM-DD' in local time */
function toLocalDate(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/** 'YYYY-MM-DD HH:MM:SS' in local time (matches SQLite datetime('now','localtime') format) */
function toLocalDateTime(d = new Date()) {
  return `${toLocalDate(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

/** 'YYYYMMDD' in local time (for invoice/booking number prefixes) */
function toLocalDateCompact(d = new Date()) {
  return toLocalDate(d).replace(/-/g, '');
}

module.exports = { toLocalDate, toLocalDateTime, toLocalDateCompact };
