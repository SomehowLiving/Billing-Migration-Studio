// Port of services/transformation.py.
import { ServerError, has, lower, strip, toFloat } from "./python.js";

export const CANONICAL_FIELDS = [
  "customer.email",
  "customer.name",
  "customer.external_id",
  "subscription.plan",
  "subscription.status",
  "subscription.start_date",
  "contract.amount",
  "contract.currency",
  "contract.billing_frequency",
];

function setNested(obj, path, value) {
  if (typeof path !== "string") throw new ServerError("mapping target is not a string");
  const parts = path.split(".");
  const last = parts.pop();
  let current = obj;
  for (const part of parts) {
    const child = has(current, part) ? current[part] : null;
    if (child === null || typeof child !== "object" || Array.isArray(child)) current[part] = {};
    current = current[part];
  }
  current[last] = value;
}

function transformRow(row, mappings) {
  const out = { customer: {}, subscription: {}, contract: {} };
  for (const [source, target] of Object.entries(mappings)) {
    if (!target) continue;
    let value = has(row, source) ? row[source] : null;
    if (value === null) continue;
    if (typeof value === "string") {
      value = strip(value);
      if (value === "") continue;
    }
    if (target === "contract.amount") {
      const amount = toFloat(value);
      if (amount !== null) value = amount;
    }
    setNested(out, target, value);
  }
  return out;
}

export function transformAll(rows, mappings) {
  if (mappings === null || typeof mappings !== "object" || Array.isArray(mappings)) {
    if (rows.length > 0) throw new ServerError("mappings has no attribute 'items'");
    return [];
  }
  return rows.map((row) => transformRow(row, mappings));
}

// First match wins, and a key also matches as part of a longer header.
const RULES = [
  ["email", "customer.email"],
  ["mail", "customer.email"],
  ["customer_email", "customer.email"],
  ["name", "customer.name"],
  ["customer_name", "customer.name"],
  ["full_name", "customer.name"],
  ["plan", "subscription.plan"],
  ["subscription_tier", "subscription.plan"],
  ["package", "subscription.plan"],
  ["tier", "subscription.plan"],
  ["status", "subscription.status"],
  ["subscription_status", "subscription.status"],
  ["amount", "contract.amount"],
  ["monthly_fee", "contract.amount"],
  ["price", "contract.amount"],
  ["fee", "contract.amount"],
  ["currency", "contract.currency"],
  ["billing_frequency", "contract.billing_frequency"],
  ["frequency", "contract.billing_frequency"],
  ["external_id", "customer.external_id"],
  ["id", "customer.external_id"],
  ["customer_id", "customer.external_id"],
  ["start_date", "subscription.start_date"],
];

export function autoSuggestMapping(headers) {
  const suggestions = [];
  for (const header of headers) {
    const normal = strip(lower(header)).replace(/[ -]/g, "_");
    const rule = RULES.find(([key]) => normal.includes(key));
    if (rule) suggestions.push([header, rule[1]]);
  }
  return Object.fromEntries(suggestions);
}
