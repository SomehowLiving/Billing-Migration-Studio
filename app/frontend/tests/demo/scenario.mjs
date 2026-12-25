// One long session with the API, played against either backend.
// `send(method, path, {body, file})` resolves to {status, body: text};
// `settle(runId)` resolves once that migration has had time to finish.
// The result is a list of [step, status, body] with ids and times normalised.

const enc = (text) => new TextEncoder().encode(text);
const latin1 = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const utf16 = (text) => Uint8Array.from([0xff, 0xfe, ...[...text].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])]);

const HARD_CASES = [
  "email,name,external_id,plan,status,amount,currency,billing_frequency,start_date",
  'a@example.com,"Quote ""Q"" Lee","id,1",Pro,active,1e3,usd,monthly,2026-01-01',
  "A@Example.com ,Same Email,id2,Pro,active,10,USD,monthly,",
  "not-an-email,Bad Email,id3,Pro,active,10,USD,monthly,",
  "b@example.com,Bad Amount,id4,Pro,active,ten,USD,monthly,",
  "c@example.com,Negative,id5,Pro,active,-5.5,USD,monthly,",
  "d@example.com,Bad Currency,id6,Pro,active,5,xyz,monthly,",
  "e@example.com,No Plan,id7, ,active,5,EUR,monthly,",
  "f@example.com,Underscore,id8,Pro,,1_000.5,jpy,,",
  "g@example.com,Short row",
  "h@example.com,Long row,id9,Pro,active,1,USD,monthly,2026-01-01,extra,cells",
  "",
  ",,,,,,,,",
  "i@example.com,\"Two\nlines\",id10,Pro,active,+7,GBP,yearly,",
].join("\n");

const FILES = {
  "hard cases.csv": enc(HARD_CASES),
  "semicolons.csv": enc("Email;Full Name;Monthly Fee;Tier\r\na@b.co;Ana;10,5;Pro\r\nc@d.co;Cy;11;Pro\r\n"),
  "tabs.TSV": enc("mail\tcustomer-name\tprice\npat@b.co\tPat\t5\nlee@b.co\tLee\t6\n"),
  "pipes.txt": enc("id|email|amount\n1|a@b.co|2.5\n2|b@b.co|3\n"),
  "quoted.csv": enc('"email";"name"\n"a@b.co";"x, y"\n"b@b.co";"z, w"\n'),
  "one column.csv": enc("email\na@b.co\nb@b.co\n"),
  "header only.csv": enc("email,name\n"),
  "blank first line.csv": enc("\nemail,name\na@b.co,Ana\n"),
  "only newline.csv": enc("\n"),
  "repeated headers.csv": enc("email,name,name\na@b.co,first,second\n"),
  "utf8.csv": enc("email,name\njose@b.co,José Núñez\nzoe@b.co,Zoë Brontë\n"),
  "utf8 with bom.csv": enc("\ufeffemail,name\na@b.co,Zoë\n"),
  "utf16.csv": utf16("email,name\na@b.co,Zoë\n"),
  "windows-1252.csv": latin1("email,name\na@b.co,Jos\xe9 L\xf3pez\nb@b.co,Fran\xe7oise\n"),
  "late accent.csv": enc(`email,name\n${"plain@example.com,Plain Name\n".repeat(400)}z@b.co,José\n`),
  "unclosed quote.csv": enc('email,name\na@b.co,"Ana\nb@b.co,Bo\n'),
  "old mac.csv": enc("email,name\ra@b.co,Ana\r"),
  "types.csv": enc("i,f,mix,mail,text,blank,special\n1,1.5,1,a@b.co,x,,nan\n-2,2,2.5,b@b.co,a@b.co, ,inf\n1_0,.5,3,,3,,1e5\n"),
};

const EXAMPLES = [
  "generic_billing_sample.csv", "chargebee_sample.csv", "stripe_sample.csv",
  "generic_billing_messy_large.csv", "chargebee_messy_large.csv", "stripe_messy_large.csv",
];

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{1,6}(?:Z|\+00:00)?$/;

function normaliser() {
  const labels = new Map();
  const label = (id) => {
    if (!labels.has(id)) labels.set(id, `id-${labels.size + 1}`);
    return labels.get(id);
  };
  const walk = (value, key) => {
    if (Array.isArray(value)) {
      const byName = (a, b) => (a.name + a.mode < b.name + b.mode ? -1 : 1);
      // The database returns a project's items in no particular order.
      return (key === "sources" || key === "mappings" || key === "runs" ? [...value].sort(byName) : value).map((v) => walk(v));
    }
    if (value && typeof value === "object") {
      // A validation error's url is a link to the docs of the installed Pydantic version.
      const keys = Object.keys(value).filter((k) => !(k === "url" && value.loc)).sort();
      return Object.fromEntries(keys.map((k) => [k, walk(value[k], k)]));
    }
    if (key === "duration_seconds" && value !== null) return "<seconds>";
    if (typeof value !== "string") return value;
    return TIME.test(value) ? "<time>" : value.replace(UUID, label);
  };
  return (text) => {
    try {
      return walk(JSON.parse(text));
    } catch {
      return walk(text);
    }
  };
}

export async function play({ send, settle, readExample }) {
  const answers = [];
  const normalise = normaliser();

  const call = async (method, path, extra = {}) => {
    const { status, body } = await send(method, path, extra);
    const shown = extra.file ? `${path} ${extra.file.name}` : path;
    answers.push([normalise(`${method} ${shown}`), status, normalise(body)]);
    return status < 400 && body.startsWith("{") ? JSON.parse(body) : null;
  };
  const get = (path) => call("GET", path);
  const post = (path, body) => call("POST", path, { body });
  const del = (path) => call("DELETE", path);
  const upload = (name, bytes) => call("POST", "/sources/csv", { file: { name, bytes } });

  const lists = async () => {
    for (const path of ["/dashboard/stats", "/sources", "/mappings", "/migrations", "/customers", "/onboarding/projects"]) {
      await get(path);
    }
  };
  const inspect = async (runId) => {
    for (const path of ["", "/records", "/records?status=failed&limit=3", "/logs", "/report", "/report?format=json", "/report?format=csv"]) {
      await get(`/migrations/${runId}${path}`);
    }
  };
  const migrate = async (source, mappings, mode) => {
    const run = await post("/migrations", { name: `${source.name} ${mode}`, source_id: source.id, mappings, mode });
    await settle(run.id);
    await inspect(run.id);
    return run;
  };
  const walkThrough = async (source) => {
    const { suggested_mapping: mappings } = await get(`/sources/${source.id}`);
    await post("/validate", { source_id: source.id, mappings });
    const dry = await migrate(source, mappings, "dry_run");
    const actual = await migrate(source, mappings, "actual");
    return { source, mappings, dry, actual };
  };

  // Signed out
  await get("/auth/session");
  await get("/auth/me");
  await get("/sources");
  await post("/mappings", {});
  await get("/onboarding/public/nope");

  // Accounts
  const account = { email: "Pat@Example.com", password: "made-up-for-tests", name: "Pat" };
  await post("/auth/register", { ...account, email: "pat" });
  await post("/auth/register", { password: account.password });
  await post("/auth/register", account);
  await post("/auth/register", account);
  await get("/auth/session");
  await post("/auth/logout");
  await get("/auth/me");
  await post("/auth/login", account);
  await get("/auth/me");

  await get("/schema/canonical");
  await lists();

  // Every example file and every sample connector, from import to report
  const done = {};
  for (const name of EXAMPLES) done[name] = await walkThrough(await upload(name, readExample(name)));
  for (const type of ["stripe", "chargebee", "internal"]) {
    done[type] = await walkThrough(await post(`/sources/${type}?limit=20`));
  }
  await lists();
  await get("/customers?limit=7");
  for (const query of ["", "?limit=0", "?limit=-1", "?limit=3", "?limit=2.5", "?limit=NaN"]) {
    await post(`/sources/stripe${query}`);
  }
  await post("/sources/chargebee");
  await post("/sources/internal");

  // Awkward files
  await upload("report.pdf", enc("email\n"));
  await upload("empty.csv", new Uint8Array());
  await call("POST", "/sources/csv", { file: null });
  const uploaded = {};
  for (const [name, bytes] of Object.entries(FILES)) {
    uploaded[name] = await upload(name, bytes);
    if (uploaded[name]) await get(`/sources/${uploaded[name].id}`);
  }
  const hard = await walkThrough(uploaded["hard cases.csv"]);
  await walkThrough(uploaded["semicolons.csv"]);

  // Mappings a visitor can pick by hand
  const types = uploaded["types.csv"];
  const oddAmounts = { mail: "customer.email", text: "subscription.plan", special: "contract.amount" };
  await post("/validate", { source_id: types.id, mappings: oddAmounts });
  await migrate(types, oddAmounts, "actual");
  const { source: internal } = done.internal;
  const numbersAsText = { mail: "customer.email", package: "subscription.plan", fee: "customer.name", is_active: "customer.external_id" };
  await migrate(internal, numbersAsText, "actual");
  await get("/customers?limit=20");
  const numberAsPlan = { mail: "customer.email", fee: "subscription.plan" };
  await post("/validate", { source_id: internal.id, mappings: numberAsPlan });
  await migrate(internal, numberAsPlan, "dry_run");
  await post("/validate", { source_id: internal.id });
  await post("/validate", { source_id: internal.id, mappings: null });
  await post("/validate", { source_id: internal.id, mappings: { mail: "", id: "customer.external_id" } });

  // Retry and rollback
  await post(`/migrations/${done.stripe.dry.id}/rollback`);
  for (const step of ["rollback", "rollback", "retry", "retry"]) {
    await post(`/migrations/${hard.actual.id}/${step}`);
    await settle(hard.actual.id);
    await inspect(hard.actual.id);
    await get("/dashboard/stats");
  }
  await get(`/migrations/${hard.actual.id}/report?format=xml`);

  // Templates
  const template = await post("/mappings", { name: "T1", description: "From x", source_type: "stripe", mappings: done.stripe.mappings });
  const second = await post("/mappings", { name: "T2", mappings: {} });
  await post("/mappings", { name: 5, mappings: { a: 1 } });
  await post("/mappings", { mappings: [] });
  await get("/mappings");

  // Onboarding
  const form = { name: "Rollout", customer_name: "Acme", description: "", source_ids: [], mapping_template_ids: [], migration_run_ids: [] };
  const project = await post("/onboarding/projects", form);
  const full = {
    ...form,
    description: "All in",
    source_ids: [done.stripe.source.id, internal.id, "gone"],
    mapping_template_ids: [template.id],
    migration_run_ids: [done.stripe.dry.id, done.chargebee.actual.id],
    go_live_date: "2026-03-01T09:30:00Z",
  };
  await call("PUT", `/onboarding/projects/${project.id}`, { body: full });
  await get(`/onboarding/projects/${project.id}`);
  await get(`/onboarding/public/${project.share_token}`);
  await get(`/onboarding/public/${project.id}`);
  const rolledBack = await post("/onboarding/projects", { ...full, name: "Second", migration_run_ids: [hard.actual.id], go_live_date: "2026-03-01" });
  await post("/onboarding/projects", { ...full, go_live_date: "soon" });
  await post("/onboarding/projects", { customer_name: null, source_ids: "x" });
  await post("/onboarding/projects");
  await get("/onboarding/projects");
  await del(`/onboarding/projects/${rolledBack.id}`);
  await del(`/onboarding/projects/${rolledBack.id}`);

  // Deleting, and what's left behind
  await del(`/mappings/${second.id}`);
  await del(`/mappings/${second.id}`);
  await del(`/sources/${done.stripe.source.id}`);
  await del(`/sources/${done.stripe.source.id}`);
  await get(`/sources/${done.stripe.source.id}`);
  await get(`/onboarding/projects/${project.id}`);
  await post(`/migrations/${done.stripe.actual.id}/retry`);
  await settle(done.stripe.actual.id);
  await inspect(done.stripe.actual.id);

  // Things that aren't there
  for (const [method, path] of [
    ["GET", "/migrations/nope"], ["GET", "/migrations/nope/records"], ["GET", "/migrations/nope/logs"],
    ["GET", "/migrations/nope/report"], ["POST", "/migrations/nope/retry"], ["POST", "/migrations/nope/rollback"],
    ["GET", "/onboarding/projects/nope"], ["GET", "/nope"], ["DELETE", "/customers"],
  ]) await call(method, path);
  await call("PUT", "/onboarding/projects/nope", { body: form });
  await post("/validate", { source_id: "nope", mappings: {} });
  await post("/migrations", { source_id: "nope", mappings: {} });
  await post("/migrations", { source_id: internal.id, mappings: {}, mode: "wet_run" });
  await post("/migrations", { source_id: internal.id, mappings: { a: null }, name: null });
  await get(`/migrations/${hard.actual.id}/records?limit=x`);
  await lists();

  return answers;
}
