// Request checks with the same answers as the backend's Pydantic models and
// query parameters: a 422 whose detail is a list of {type, loc, msg, input}.
import { HttpError, has } from "./python.js";

const problem = (type, loc, msg, input) => ({ type, loc, msg, input });

const isDict = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

const DATE_RE = /^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d{1,6})?)?(?:Z|[+-]\d\d:?\d\d)?)?$/;

// Each check adds to `problems` and returns the value to keep.
const string = (value, loc, problems) => {
  if (typeof value !== "string") problems.push(problem("string_type", loc, "Input should be a valid string", value));
  return value;
};
const nullable = (check) => (value, loc, problems) => (value === null ? null : check(value, loc, problems));
const stringDict = (value, loc, problems) => {
  if (!isDict(value)) problems.push(problem("dict_type", loc, "Input should be a valid dictionary", value));
  else Object.entries(value).forEach(([key, item]) => string(item, [...loc, key], problems));
  return value;
};
const stringList = (value, loc, problems) => {
  if (!Array.isArray(value)) problems.push(problem("list_type", loc, "Input should be a valid list", value));
  else value.forEach((item, i) => string(item, [...loc, i], problems));
  return value;
};
const email = (value, loc, problems) => {
  string(value, loc, problems);
  if (typeof value !== "string") return value;
  const [, domain] = /^[^@\s]+@([^@\s]+)$/.exec(value.trim()) || [];
  if (!domain) {
    const reason = "An email address must have an @-sign.";
    const message = `value is not a valid email address: ${reason}`;
    problems.push({ ...problem("value_error", loc, message, value), ctx: { reason } });
  }
  return value.trim();
};
const date = (value, loc, problems) => {
  if (typeof value !== "string" || !DATE_RE.test(value) || Number.isNaN(Date.parse(value))) {
    const error = String(value).length < 10 ? "input is too short" : "invalid format";
    const message = `Input should be a valid datetime or date, ${error}`;
    problems.push({ ...problem("datetime_from_date_parsing", loc, message, value), ctx: { error } });
    return value;
  }
  const [day, time = "00:00"] = value.split(/[T ]/);
  const clock = time.replace(/(Z|[+-]\d\d:?\d\d)$/, "");
  return `${day}T${clock.length === 5 ? `${clock}:00` : clock}`;
};

const REQUIRED = Symbol("required");

export const RegisterIn = { email: [email, REQUIRED], name: [nullable(string), "User"] };
export const LoginIn = { email: [email, REQUIRED] };
export const MappingTemplateIn = {
  name: [string, REQUIRED],
  description: [nullable(string), ""],
  source_type: [nullable(string), "csv"],
  mappings: [stringDict, REQUIRED],
};
export const MigrationRunIn = {
  name: [nullable(string), "Migration"],
  source_id: [string, REQUIRED],
  mappings: [stringDict, REQUIRED],
  mode: [string, "dry_run"],
  mapping_template_id: [nullable(string), null],
};
export const OnboardingProjectIn = {
  name: [string, REQUIRED],
  customer_name: [string, REQUIRED],
  customer_logo_url: [nullable(string), null],
  description: [nullable(string), ""],
  source_ids: [stringList, []],
  mapping_template_ids: [stringList, []],
  migration_run_ids: [stringList, []],
  go_live_date: [nullable(date), null],
};

function reject(problems) {
  if (problems.length > 0) throw new HttpError(422, problems);
}

export function parseBody(schema, body) {
  if (body === null || body === undefined) reject([problem("missing", ["body"], "Field required", null)]);
  const problems = [];
  const out = {};
  for (const [key, [check, fallback]] of Object.entries(schema)) {
    if (has(body, key)) out[key] = check(body[key], ["body", key], problems);
    else if (fallback === REQUIRED) problems.push(problem("missing", ["body", key], "Field required", body));
    else out[key] = fallback;
  }
  reject(problems);
  return out;
}

export function parseIntParam(query, name, fallback) {
  const raw = query.get(name);
  if (raw === null) return fallback;
  if (!/^\s*[+-]?\d+(?:\.0*)?\s*$/.test(raw)) {
    reject([problem("int_parsing", ["query", name], "Input should be a valid integer, unable to parse string as an integer", raw)]);
  }
  return Number(raw);
}
