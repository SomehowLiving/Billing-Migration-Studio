// Sample rows from services/stripe_service.py and services/connectors.py.
// The Stripe import always uses the sample rows: there is no key and no request here.

const row = (keys) => (...values) => Object.fromEntries(keys.map((key, i) => [key, values[i]]));

const stripeRow = row(["id", "email", "name", "plan", "amount", "currency", "status"]);
const STRIPE = [
  stripeRow("cus_mock_001", "alice@acme.com", "Alice Cooper", "Pro", 49, "USD", "active"),
  stripeRow("cus_mock_002", "bob@globex.com", "Bob Stone", "Starter", 19, "USD", "active"),
  stripeRow("cus_mock_003", "carol@initech.com", "Carol Diaz", "Enterprise", 499, "USD", "active"),
  stripeRow("cus_mock_004", "dan@hooli.com", "Dan Egan", "Pro", 49, "USD", "past_due"),
  stripeRow("cus_mock_005", "eve@piedpiper.com", "Eve Lin", "Starter", 19, "USD", "canceled"),
  stripeRow("cus_mock_006", "frank@umbrella.com", "Frank Yu", "Pro", 49, "USD", "active"),
  stripeRow("cus_mock_007", "grace@stark.com", "Grace Hopper", "Enterprise", 999, "USD", "active"),
  stripeRow("cus_mock_008", "henry@wayne.com", "Henry Cole", "Pro", 49, "USD", "active"),
  stripeRow("cus_mock_009", "", "Bad Record", "Pro", 49, "USD", "active"),
  stripeRow("cus_mock_010", "ivy@acme.com", "Ivy Park", "", -10, "USD", "active"),
];

const chargebeeRow = row([
  "customer_id", "customer_email", "first_name", "last_name", "subscription_tier",
  "billing_period", "plan_amount", "plan_currency", "subscription_status",
]);
const CHARGEBEE = [
  chargebeeRow("cb_001", "lara@chargebee-demo.com", "Lara", "Mendes", "Growth", "month", 79, "USD", "active"),
  chargebeeRow("cb_002", "marco@chargebee-demo.com", "Marco", "Singh", "Scale", "month", 249, "USD", "active"),
  chargebeeRow("cb_003", "nina@chargebee-demo.com", "Nina", "Park", "Starter", "year", 19, "EUR", "active"),
  chargebeeRow("cb_004", "omar@chargebee-demo.com", "Omar", "Yusuf", "Growth", "month", 79, "GBP", "paused"),
  chargebeeRow("cb_005", "", "", "Missing", "", "month", 79, "USD", "active"),
];

const internalRow = row(["id", "mail", "full_name", "package", "fee", "currency", "frequency", "is_active"]);
const INTERNAL = [
  internalRow("INT-1001", "ravi@acmelegacy.io", "Ravi Sharma", "Premium", 149, "USD", "monthly", true),
  internalRow("INT-1002", "sasha@acmelegacy.io", "Sasha O'Neil", "Standard", 49, "USD", "monthly", true),
  internalRow("INT-1003", "tom@acmelegacy.io", "Tom Wright", "Premium", 149, "USD", "monthly", false),
  internalRow("INT-1004", "uma@acmelegacy.io", "Uma Patel", "Enterprise", 999, "USD", "yearly", true),
];

export const randomChoice = (options) => options[Math.floor(Math.random() * options.length)];

function fill(base, limit, makeRow) {
  const rows = [...base];
  while (rows.length < limit) rows.push(makeRow(rows.length + 1));
  return rows.slice(0, limit);
}

export const stripeRows = (limit, choice) => fill(STRIPE, limit, (i) => stripeRow(
  `cus_mock_${String(i).padStart(3, "0")}`, `user${i}@example.com`, `User ${i}`,
  choice(["Starter", "Pro", "Enterprise"]), choice([19, 49, 199, 499]), "USD", "active",
));

export const chargebeeRows = (limit, choice) => fill(CHARGEBEE, limit, (i) => chargebeeRow(
  `cb_${String(i).padStart(3, "0")}`, `user${i}@chargebee-demo.com`, `User${i}`, "Doe",
  choice(["Starter", "Growth", "Scale"]), choice(["month", "year"]), choice([19, 79, 249]), "USD", "active",
));

export const internalRows = (limit, choice) => fill(INTERNAL, limit, (i) => internalRow(
  `INT-${1000 + i}`, `user${i}@acmelegacy.io`, `Legacy User ${i}`,
  choice(["Standard", "Premium", "Enterprise"]), choice([49, 149, 999]), "USD", "monthly", true,
));
