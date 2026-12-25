// Port of the /migrations/{id}/report handler.
import { secondsBetween } from "./python.js";

export function jsonReport(run, records, logs) {
  return {
    migration: {
      id: run.id,
      name: run.name,
      mode: run.mode,
      status: run.status,
      started_at: run.started_at,
      completed_at: run.completed_at,
      duration_seconds: run.completed_at ? secondsBetween(run.started_at, run.completed_at) : null,
      total_records: run.total_records,
      successful_records: run.successful_records,
      failed_records: run.failed_records,
      validation_errors: run.validation_errors,
      summary: run.summary,
    },
    records: records.map(({ source_id, status, error_message, record_type }) => (
      { source_id, status, error_message, record_type }
    )),
    logs: logs.map(({ level, message, created_at }) => ({ level, message, created_at })),
  };
}

const cell = (value) => {
  const text = value ?? "";
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export function csvReport(records) {
  const rows = records.map((r) => [r.source_id, r.record_type, r.status, r.error_message]);
  return [["source_id", "record_type", "status", "error_message"], ...rows]
    .map((row) => `${row.map(cell).join(",")}\r\n`)
    .join("");
}
