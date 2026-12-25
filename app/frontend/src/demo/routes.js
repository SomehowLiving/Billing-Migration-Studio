// Port of the route handlers in server.py. createApp() returns a function that
// takes a plain request and answers {status, headers, body}, where body is the
// text the backend would send. Nothing here knows about axios or the page.
import { HttpError, ServerError, newId, utcNow } from "./python.js";
import { inferSchema, parseCsv } from "./csv.js";
import { CANONICAL_FIELDS, autoSuggestMapping, transformAll } from "./mapping.js";
import { validateAll } from "./validation.js";
import { chargebeeRows, internalRows, randomChoice, stripeRows } from "./connectors.js";
import { resetForRetry, rollBack, runMigration } from "./runner.js";
import { projectPayload } from "./onboarding.js";
import { csvReport, jsonReport } from "./report.js";
import {
  LoginIn, MappingTemplateIn, MigrationRunIn, OnboardingProjectIn, RegisterIn, parseBody, parseIntParam,
} from "./schemas.js";

const newest = (items, key = "created_at") => (
  [...items].sort((a, b) => (a[key] < b[key] ? 1 : -1))
);
const limited = (items, limit) => (limit < 0 ? items : items.slice(0, limit));

function find(items, id, label) {
  const item = items.find((i) => i.id === id);
  if (!item) throw new HttpError(404, `${label} not found`);
  return item;
}

const userOut = ({ id, email, name, role }) => ({ id, email, name, role });

const sourceOut = (s) => ({
  id: s.id,
  name: s.name,
  type: s.type,
  config: s.config,
  inferred_schema: s.inferred_schema,
  row_count: s.raw_rows.length,
  created_at: s.created_at,
});

const runOut = ({ mappings, mapping_template_id, ...run }) => run;

function addSource(db, { name, type, config, rows }) {
  const source = {
    id: newId(),
    name,
    type,
    config,
    raw_rows: rows,
    inferred_schema: inferSchema(rows, config.headers),
    created_at: utcNow(),
  };
  db.sources.push(source);
  return sourceOut(source);
}

const headersOf = (rows) => (rows.length > 0 ? Object.keys(rows[0]) : []);

// ---------- Auth ----------
// Accounts here are a name and an email. Passwords are never read, so any works.

function signIn({ db, session }, user) {
  db.currentUserId = user.id;
  session.setSignedOut(false);
  return userOut(user);
}

function addUser(db, email, name) {
  const user = { id: newId(), email, name, role: "user", created_at: utcNow() };
  db.users.push(user);
  return user;
}

function register(ctx) {
  const payload = parseBody(RegisterIn, ctx.body);
  const email = payload.email.toLowerCase();
  if (ctx.db.users.some((u) => u.email === email)) throw new HttpError(400, "Email already registered");
  return signIn(ctx, addUser(ctx.db, email, payload.name || "User"));
}

function login(ctx) {
  const email = parseBody(LoginIn, ctx.body).email.toLowerCase();
  return signIn(ctx, ctx.db.users.find((u) => u.email === email) || addUser(ctx.db, email, "User"));
}

function currentUser({ db, session }) {
  return session.isSignedOut() ? null : db.users.find((u) => u.id === db.currentUserId) || null;
}

function getSession(ctx) {
  const user = currentUser(ctx);
  return { authenticated: Boolean(user), user: user && userOut(user) };
}

// ---------- Data sources ----------

function uploadCsv({ db, file }) {
  if (!file) {
    throw new HttpError(422, [{ type: "missing", loc: ["body", "file"], msg: "Field required", input: null }]);
  }
  if (!/\.(csv|tsv|txt)$/.test(file.name.toLowerCase())) {
    throw new HttpError(400, "Only CSV/TSV files are supported");
  }
  if (file.bytes.length === 0) throw new HttpError(400, "Empty file");
  const { rows, encoding, delimiter, headers } = parseCsv(file.bytes);
  return addSource(db, {
    name: file.name, type: "csv", rows, config: { filename: file.name, encoding, delimiter, headers },
  });
}

function importStripe({ db, query, choice }) {
  const limit = parseIntParam(query, "limit", 50);
  const rows = stripeRows(limit, choice);
  return addSource(db, {
    name: "Stripe Import (mock)", type: "stripe", rows, config: { mode: "mock", headers: headersOf(rows), limit },
  });
}

function importChargebee({ db, query, choice }) {
  const rows = chargebeeRows(parseIntParam(query, "limit", 25), choice);
  return addSource(db, {
    name: "Chargebee Import (mock)", type: "chargebee", rows, config: { mode: "mock", headers: headersOf(rows) },
  });
}

function importInternal({ db, query, choice }) {
  const rows = internalRows(parseIntParam(query, "limit", 20), choice);
  return addSource(db, {
    name: "Internal Billing (mock)", type: "internal", rows, config: { mode: "mock", headers: headersOf(rows) },
  });
}

function getSource({ db, params: [id] }) {
  const source = find(db.sources, id, "Source");
  return {
    ...sourceOut(source),
    preview: source.raw_rows.slice(0, 20),
    headers: source.config.headers,
    suggested_mapping: autoSuggestMapping(source.config.headers),
  };
}

function deleteSource({ db, params: [id] }) {
  const source = find(db.sources, id, "Source");
  db.sources = db.sources.filter((s) => s !== source);
  return { ok: true };
}

// ---------- Mapping templates ----------

function createMapping({ db, body }) {
  const template = { id: newId(), ...parseBody(MappingTemplateIn, body), created_at: utcNow() };
  db.mappings.push(template);
  return template;
}

function deleteMapping({ db, params: [id] }) {
  const template = find(db.mappings, id, "Mapping");
  db.mappings = db.mappings.filter((m) => m !== template);
  return { ok: true };
}

// ---------- Validation preview ----------

function validatePreview({ db, body }) {
  const { source_id: sourceId, mappings = {} } = body || {};
  const canonical = transformAll(find(db.sources, sourceId, "Source").raw_rows, mappings);
  const { valid, invalid, detailed } = validateAll(canonical);
  return {
    valid,
    invalid,
    total: canonical.length,
    sample_errors: detailed.filter((d) => d.errors.length > 0).slice(0, 25),
    preview: canonical.slice(0, 10),
  };
}

// ---------- Migrations ----------

function createMigration({ db, body, runLater }) {
  const payload = parseBody(MigrationRunIn, body);
  const source = find(db.sources, payload.source_id, "Source");
  if (!["dry_run", "actual"].includes(payload.mode)) throw new HttpError(400, "mode must be dry_run or actual");
  const run = {
    id: newId(),
    name: payload.name || "Migration",
    source_id: payload.source_id,
    source_type: source.type,
    mapping_template_id: payload.mapping_template_id,
    mappings: payload.mappings,
    mode: payload.mode,
    status: "pending",
    started_at: utcNow(),
    completed_at: null,
    total_records: 0,
    successful_records: 0,
    failed_records: 0,
    validation_errors: 0,
    summary: {},
  };
  db.runs.push(run);
  runLater(run.id);
  return runOut(run);
}

function getRecords({ db, params: [id], query }) {
  const status = query.get("status");
  const limit = parseIntParam(query, "limit", 200);
  const records = db.records.filter((r) => r.migration_run_id === id && (!status || r.status === status));
  return limited(newest(records), limit).map(({ migration_run_id, ...record }) => record);
}

const getLogs = ({ db, params: [id] }) => db.logs
  .filter((l) => l.migration_run_id === id)
  .map(({ migration_run_id, ...entry }) => entry);

function retry({ db, params: [id], runLater }) {
  const run = find(db.runs, id, "Migration");
  resetForRetry(db, run);
  runLater(run.id);
  return { ok: true };
}

function rollback({ db, params: [id] }) {
  const run = find(db.runs, id, "Migration");
  if (run.mode !== "actual") throw new HttpError(400, "Only actual runs can be rolled back");
  return { ok: true, rolled_back: rollBack(db, run) };
}

function getReport({ db, params: [id], query, headers }) {
  const format = query.get("format") ?? "json";
  const run = find(db.runs, id, "Migration");
  const records = db.records.filter((r) => r.migration_run_id === id);
  if (format === "json") return jsonReport(run, records, db.logs.filter((l) => l.migration_run_id === id));
  if (format !== "csv") throw new HttpError(400, "format must be json or csv");
  headers["content-type"] = "text/csv; charset=utf-8";
  headers["content-disposition"] = `attachment; filename=migration_${id}.csv`;
  return csvReport(records);
}

// ---------- Onboarding ----------

function createProject({ db, body }) {
  const project = {
    id: newId(), share_token: newId(), ...parseBody(OnboardingProjectIn, body), created_at: utcNow(),
  };
  db.projects.push(project);
  return projectPayload(db, project);
}

function updateProject({ db, params: [id], body }) {
  const payload = parseBody(OnboardingProjectIn, body);
  return projectPayload(db, Object.assign(find(db.projects, id, "Project"), payload));
}

function deleteProject({ db, params: [id] }) {
  const project = find(db.projects, id, "Project");
  db.projects = db.projects.filter((p) => p !== project);
  return { ok: true };
}

function publicProject({ db, params: [token] }) {
  const project = db.projects.find((p) => p.share_token === token);
  if (!project) throw new HttpError(404, "Project not found");
  return projectPayload(db, project);
}

// ---------- Dashboard ----------

function dashboardStats({ db }) {
  const withStatus = (...statuses) => db.runs.filter((r) => statuses.includes(r.status)).length;
  return {
    total_runs: db.runs.length,
    completed: withStatus("completed"),
    failed: withStatus("failed"),
    running: withStatus("pending", "running"),
    sources: db.sources.length,
    customers_migrated: db.customers.length,
    subscriptions: db.subscriptions.length,
    contracts: db.contracts.length,
    recent_runs: newest(db.runs, "started_at").slice(0, 5).map((r) => ({
      id: r.id,
      name: r.name,
      status: r.status,
      mode: r.mode,
      successful_records: r.successful_records,
      failed_records: r.failed_records,
      started_at: r.started_at,
    })),
  };
}

const listCustomers = ({ db, query }) => (
  limited(newest(db.customers), parseIntParam(query, "limit", 100))
);

const PUBLIC = true;

const ROUTES = [
  ["POST", "/auth/register", register, PUBLIC],
  ["POST", "/auth/login", login, PUBLIC],
  ["POST", "/auth/logout", ({ session }) => { session.setSignedOut(true); return { ok: true }; }, PUBLIC],
  ["GET", "/auth/session", getSession, PUBLIC],
  ["GET", "/auth/me", (ctx) => userOut(currentUser(ctx))],
  ["GET", "/schema/canonical", () => ({ fields: CANONICAL_FIELDS })],
  ["POST", "/sources/csv", uploadCsv],
  ["POST", "/sources/stripe", importStripe],
  ["POST", "/sources/chargebee", importChargebee],
  ["POST", "/sources/internal", importInternal],
  ["GET", "/sources", ({ db }) => newest(db.sources).map(sourceOut)],
  ["GET", "/sources/:id", getSource],
  ["DELETE", "/sources/:id", deleteSource],
  ["GET", "/mappings", ({ db }) => newest(db.mappings)],
  ["POST", "/mappings", createMapping],
  ["DELETE", "/mappings/:id", deleteMapping],
  ["POST", "/validate", validatePreview],
  ["POST", "/migrations", createMigration],
  ["GET", "/migrations", ({ db }) => newest(db.runs, "started_at").map(runOut)],
  ["GET", "/migrations/:id", ({ db, params: [id] }) => runOut(find(db.runs, id, "Migration"))],
  ["GET", "/migrations/:id/records", getRecords],
  ["GET", "/migrations/:id/logs", getLogs],
  ["POST", "/migrations/:id/retry", retry],
  ["POST", "/migrations/:id/rollback", rollback],
  ["GET", "/migrations/:id/report", getReport],
  ["POST", "/onboarding/projects", createProject],
  ["GET", "/onboarding/projects", ({ db }) => newest(db.projects).map((p) => projectPayload(db, p))],
  ["GET", "/onboarding/projects/:id", ({ db, params: [id] }) => projectPayload(db, find(db.projects, id, "Project"))],
  ["PUT", "/onboarding/projects/:id", updateProject],
  ["DELETE", "/onboarding/projects/:id", deleteProject],
  ["GET", "/onboarding/public/:token", publicProject, PUBLIC],
  ["GET", "/dashboard/stats", dashboardStats],
  ["GET", "/customers", listCustomers],
].map(([method, path, handler, isPublic = false]) => ({
  method, handler, isPublic, pattern: new RegExp(`^${path.replace(/:\w+/g, "([^/]+)")}$`),
}));

function route(method, path) {
  const matches = ROUTES.map((r) => ({ ...r, match: r.pattern.exec(path) })).filter((r) => r.match);
  if (matches.length === 0) throw new HttpError(404, "Not Found");
  const found = matches.find((r) => r.method === method);
  if (!found) throw new HttpError(405, "Method Not Allowed");
  return { ...found, params: found.match.slice(1).map(decodeURIComponent) };
}

/** Like Starlette, refuses numbers JSON can't hold. */
function toJson(body) {
  return JSON.stringify(body, (key, value) => {
    if (typeof value === "number" && !Number.isFinite(value)) throw new ServerError("not JSON compliant");
    return value;
  });
}

const memorySession = () => {
  let signedOut = false;
  return { isSignedOut: () => signedOut, setSignedOut: (value) => { signedOut = value; } };
};

/**
 * store:   from createStore(), already holding a database
 * session: remembers whether the visitor signed out
 * defer:   runs a function after the response is out, like BackgroundTasks
 * choice:  random.choice, replaceable in tests
 */
export function createApp({
  store, session = memorySession(), defer = (task) => setTimeout(task, 0), choice = randomChoice,
}) {
  const runLater = (runId) => defer(() => {
    const db = store.read();
    try {
      runMigration(db, runId);
    } catch (error) {
      if (!(error instanceof ServerError)) throw error;
    }
    store.write(db);
  });

  /** request: {method, path: "/sources?limit=5", body, file: {name, bytes}} */
  return function handle({ method, path, body, file }) {
    const headers = { "content-type": "application/json" };
    try {
      const [pathname, search = ""] = path.split("?");
      const { handler, isPublic, params } = route(method, pathname);
      const db = store.read();
      const ctx = {
        db, session, params, query: new URLSearchParams(search), body, file, headers, runLater, choice,
      };
      if (!isPublic && !currentUser(ctx)) throw new HttpError(401, "Not authenticated");
      const answer = handler(ctx);
      if (method !== "GET") store.write(db);
      return { status: 200, headers, body: typeof answer === "string" ? answer : toJson(answer) };
    } catch (error) {
      if (error instanceof HttpError) {
        return { status: error.status, headers, body: JSON.stringify({ detail: error.detail }) };
      }
      if (error instanceof ServerError) {
        return { status: 500, headers: { "content-type": "text/plain; charset=utf-8" }, body: "Internal Server Error" };
      }
      throw error;
    }
  };
}
