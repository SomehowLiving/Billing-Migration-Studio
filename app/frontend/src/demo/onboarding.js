// Port of _build_project_payload in server.py.
import { round1 } from "./python.js";

const sum = (runs, key) => runs.reduce((total, run) => total + (run[key] || 0), 0);

export function projectPayload(db, project) {
  const pick = (items, ids) => items.filter((item) => (ids || []).includes(item.id));
  const sources = pick(db.sources, project.source_ids);
  const mappings = pick(db.mappings, project.mapping_template_ids);
  const runs = pick(db.runs, project.migration_run_ids);

  const total = sum(runs, "total_records");
  const successful = sum(runs, "successful_records");
  const failed = sum(runs, "failed_records");
  const allFinished = runs.length > 0 && runs.every((r) => ["completed", "rolled_back"].includes(r.status));
  const dryRuns = runs.filter((r) => r.mode === "dry_run");
  const actualRuns = runs.filter((r) => r.mode === "actual");

  const checklist = [
    { step: "Connect data sources", done: sources.length > 0, count: sources.length },
    { step: "Define field mappings", done: mappings.length > 0, count: mappings.length },
    { step: "Run validation (dry-run)", done: dryRuns.length > 0, count: dryRuns.length },
    { step: "Execute migration", done: actualRuns.some((r) => r.status === "completed"), count: actualRuns.length },
    { step: "Migration completed successfully", done: allFinished && successful > 0, count: successful },
  ];
  const progress = Math.round((checklist.filter((c) => c.done).length / checklist.length) * 100);

  return {
    id: project.id,
    name: project.name,
    customer_name: project.customer_name,
    customer_logo_url: project.customer_logo_url,
    description: project.description,
    share_token: project.share_token,
    go_live_date: project.go_live_date,
    created_at: project.created_at,
    sources: sources.map((s) => ({ id: s.id, name: s.name, type: s.type, row_count: s.raw_rows.length })),
    mappings: mappings.map((m) => ({ id: m.id, name: m.name, fields_mapped: Object.keys(m.mappings).length })),
    runs: runs.map((r) => ({
      id: r.id,
      name: r.name,
      mode: r.mode,
      status: r.status,
      total_records: r.total_records,
      successful_records: r.successful_records,
      failed_records: r.failed_records,
      started_at: r.started_at,
    })),
    stats: {
      total_records: total,
      successful,
      failed,
      success_rate: total ? round1((successful / total) * 100) : 0,
    },
    checklist,
    progress,
    is_complete: progress === 100,
  };
}
