// Port of services/validation.py.
import { get, lower, or, strip, toFloat, upper } from "./python.js";

const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const SUPPORTED_CURRENCIES = new Set(["USD", "EUR", "GBP", "INR", "CAD", "AUD", "JPY"]);

const emailOf = (record) => lower(strip(or(get(or(get(record, "customer"), {}), "email"), "")));

function validateRecord(record) {
  const errors = [];
  const subscription = or(get(record, "subscription"), {});
  const contract = or(get(record, "contract"), {});

  const email = emailOf(record);
  if (!email) errors.push("Missing email");
  else if (!EMAIL_RE.test(email)) errors.push("Invalid email format");

  if (!strip(or(get(subscription, "plan"), ""))) errors.push("Missing plan");

  const amount = get(contract, "amount");
  if (amount !== null && amount !== "") {
    const number = toFloat(amount);
    if (number === null) errors.push("Invalid amount value");
    else if (number < 0) errors.push("Negative amount");
  }

  const currency = upper(or(get(contract, "currency"), "USD"));
  if (!SUPPORTED_CURRENCIES.has(currency)) errors.push(`Unsupported currency: ${currency}`);

  return errors;
}

export function validateAll(records) {
  const seen = new Set();
  let valid = 0;
  const detailed = records.map((record, index) => {
    const errors = validateRecord(record);
    const email = emailOf(record);
    if (email && seen.has(email)) errors.push("Duplicate email");
    if (email) seen.add(email);
    if (errors.length === 0) valid += 1;
    return { index, errors, record };
  });
  return { valid, invalid: records.length - valid, detailed };
}
