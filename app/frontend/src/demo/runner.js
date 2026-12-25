// Port of services/migration_runner.py, plus the retry and rollback handlers.
import { dbText, get, lower, newId, or, strip, toFloat, upper, utcNow } from "./python.js";
import { transformAll } from "./mapping.js";
import { validateAll } from "./validation.js";

const log = (run, level, message) => ({
  id: newId(), migration_run_id: run.id, level, message, created_at: utcNow(),
});

/**
 * Runs one migration. If a row makes the original raise (a number mapped to
 * "plan", for example) this throws too, and the run stays "running" as it does there.
 */
export function runMigration(db, runId) {
  const run = db.runs.find((r) => r.id === runId);
  if (!run) return;
  run.status = "running";
  run.started_at = utcNow();

  const source = db.sources.find((s) => s.id === run.source_id);
  if (!source) {
    run.status = "failed";
    run.completed_at = utcNow();
    db.logs.push(log(run, "error", "Source data not found"));
    return;
  }

  const canonical = transformAll(source.raw_rows, run.mappings);
  const { valid, invalid, detailed } = validateAll(canonical);
  db.logs.push(log(run, "info", `Transformed ${canonical.length} rows. Valid=${valid}, Invalid=${invalid}`));

  for (const { index, errors, record } of detailed) {
    const sourceId = or(get(record.customer, "external_id"), `row-${index}`);
    const failed = errors.length > 0;
    const customerId = failed || run.mode === "dry_run" ? null : writeCustomer(db, run, record);
    db.records.push({
      id: newId(),
      migration_run_id: run.id,
      record_type: "customer",
      source_id: dbText(sourceId),
      target_id: customerId,
      status: failed ? "failed" : "success",
      error_message: failed ? errors.join("; ") : null,
      payload: record,
      created_at: utcNow(),
    });
  }

  run.total_records = canonical.length;
  run.validation_errors = invalid;
  run.successful_records = valid;
  run.failed_records = invalid;
  run.completed_at = utcNow();
  run.status = "completed";
  run.summary = {
    valid, invalid, successful: valid, failed: invalid, total: canonical.length, mode: run.mode,
  };
  db.logs.push(log(run, "info", `Run completed. Success=${valid}, Failed=${invalid}`));
}

function writeCustomer(db, run, { customer, subscription, contract }) {
  const id = newId();
  db.customers.push({
    id,
    email: lower(strip(customer.email)),
    name: dbText(or(get(customer, "name"), "")),
    external_id: dbText(get(customer, "external_id")),
    source_system: run.source_type,
    created_at: utcNow(),
  });
  db.subscriptions.push({
    id: newId(),
    customer_id: id,
    plan_name: subscription.plan,
    status: get(subscription, "status") ?? "active",
  });
  if (get(contract, "amount") !== null) {
    db.contracts.push({
      id: newId(),
      customer_id: id,
      amount: toFloat(contract.amount),
      currency: upper(or(get(contract, "currency"), "USD")),
      billing_frequency: or(get(contract, "billing_frequency"), "monthly"),
    });
  }
  return id;
}

/** Clears the last attempt. Customers it already wrote stay, as in the backend. */
export function resetForRetry(db, run) {
  db.records = db.records.filter((r) => r.migration_run_id !== run.id);
  db.logs = db.logs.filter((l) => l.migration_run_id !== run.id);
  Object.assign(run, {
    status: "pending", successful_records: 0, failed_records: 0, validation_errors: 0, summary: {},
  });
}

export function rollBack(db, run) {
  const written = db.records.filter(
    (r) => r.migration_run_id === run.id && r.status === "success" && r.target_id,
  );
  const ids = new Set(written.map((r) => r.target_id));
  db.subscriptions = db.subscriptions.filter((s) => !ids.has(s.customer_id));
  db.contracts = db.contracts.filter((c) => !ids.has(c.customer_id));
  db.customers = db.customers.filter((c) => !ids.has(c.id));
  written.forEach((r) => { r.status = "rolled_back"; });
  run.status = "rolled_back";
  run.successful_records = Math.max(0, run.successful_records - written.length);
  return written.length;
}
