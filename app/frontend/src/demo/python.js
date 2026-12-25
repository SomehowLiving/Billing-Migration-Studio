// Small stand-ins for the Python behaviour the backend relies on, so the ported
// code reaches the same answers (and fails in the same places) as the original.

/** An exception the backend doesn't catch: the visitor gets a plain 500. */
export class ServerError extends Error {}

/** A FastAPI HTTPException. */
export class HttpError extends Error {
  constructor(status, detail) {
    super(typeof detail === "string" ? detail : "Request error");
    this.status = status;
    this.detail = detail;
  }
}

export const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

const isDict = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/** Python truthiness: empty lists and dicts are false too. */
export function truthy(value) {
  if (Array.isArray(value)) return value.length > 0;
  if (isDict(value)) return Object.keys(value).length > 0;
  return Number.isNaN(value) || Boolean(value);
}

export const or = (value, fallback) => (truthy(value) ? value : fallback);

/** dict.get(key), which only dicts have. */
export function get(dict, key) {
  if (!isDict(dict)) throw new ServerError("object has no attribute 'get'");
  const value = has(dict, key) ? dict[key] : null;
  return value === undefined ? null : value;
}

const EDGE_SPACE = "[\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]+";
const STRIP_RE = new RegExp(`^${EDGE_SPACE}|${EDGE_SPACE}$`, "g");

function text(value) {
  if (typeof value !== "string") throw new ServerError("object is not a string");
  return value;
}

export const strip = (value) => text(value).replace(STRIP_RE, "");
export const lower = (value) => text(value).toLowerCase();
export const upper = (value) => text(value).toUpperCase();

/**
 * str(value). Every number in the source rows is a Python float (CSV cells are
 * strings, and the sample connectors only use floats), so 79 prints as "79.0".
 */
export function str(value) {
  if (value === true) return "True";
  if (value === false) return "False";
  if (typeof value === "number" && Number.isInteger(value)) return `${value}.0`;
  return String(value);
}

/** What a text column gives back after storing a value that wasn't text. */
export function dbText(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value ? "1" : "0";
  return str(value);
}

const DIGITS = "\\d+(?:_\\d+)*";
const INT_RE = new RegExp(`^[+-]?${DIGITS}$`);
const FLOAT_RE = new RegExp(`^[+-]?(?:${DIGITS}(?:\\.(?:${DIGITS})?)?|\\.${DIGITS})(?:e[+-]?${DIGITS})?$`, "i");
const SPECIAL_FLOAT_RE = /^([+-]?)(inf|infinity|nan)$/i;

export const isInt = (value) => INT_RE.test(strip(value));

/** float(value), or null where Python raises ValueError or TypeError. */
export function toFloat(value) {
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value !== "string") return null;
  const trimmed = strip(value);
  if (FLOAT_RE.test(trimmed)) return Number(trimmed.replace(/_/g, ""));
  const special = SPECIAL_FLOAT_RE.exec(trimmed);
  if (!special) return null;
  if (special[2].toLowerCase() === "nan") return NaN;
  return special[1] === "-" ? -Infinity : Infinity;
}

/** round(value, 1): exact halves go to the even digit, unlike toFixed. */
export function round1(value) {
  const tenths = value * 10;
  const floor = Math.floor(tenths);
  if (tenths - floor === 0.5 && Number.isInteger(value * 4)) {
    return (floor % 2 === 0 ? floor : floor + 1) / 10;
  }
  return Number(value.toFixed(1));
}

let lastMicros = 0;

/** UTC time in Python's isoformat. Never repeats, because lists are sorted by it. */
export function utcNow() {
  lastMicros = Math.max(Date.now() * 1000, lastMicros + 1);
  const seconds = new Date(Math.floor(lastMicros / 1000)).toISOString().slice(0, 19);
  return `${seconds}.${String(lastMicros % 1000000).padStart(6, "0")}+00:00`;
}

export function secondsBetween(start, end) {
  const micros = (iso) => Date.parse(`${iso.slice(0, 19)}Z`) * 1000 + Number(iso.slice(20, 26));
  return (micros(end) - micros(start)) / 1000000;
}

export function newId() {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // randomUUID is missing on plain http pages.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}
