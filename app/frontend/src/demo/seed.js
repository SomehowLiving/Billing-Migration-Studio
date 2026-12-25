// First-visit data, made by sending the sample files through the same requests the pages use.
import { emptyDb } from "./store.js";
import { SAMPLES } from "./samples.js";
import { createApp } from "./routes.js";
import { newId, utcNow } from "./python.js";

const DEMO_USER = { name: "Demo user", email: "demo@example.com", role: "admin" };

export function seed(store) {
  const user = { id: newId(), ...DEMO_USER, created_at: utcNow() };
  store.write({ ...emptyDb(), users: [user], currentUserId: user.id });

  const tasks = [];
  const handle = createApp({ store, defer: (task) => tasks.push(task) });
  const send = (method, path, extra) => JSON.parse(handle({ method, path, ...extra }).body);

  const uploads = Object.entries(SAMPLES).map(([name, text]) => (
    send("POST", "/sources/csv", { file: { name, bytes: new TextEncoder().encode(text) } })
  ));
  const source = uploads.find((s) => s.name === "generic_billing_sample.csv");
  const { suggested_mapping: mappings } = send("GET", `/sources/${source.id}`);

  send("POST", "/mappings", {
    body: { name: "Generic billing", description: `From ${source.name}`, source_type: source.type, mappings },
  });
  for (const [name, mode] of [["Generic billing check", "dry_run"], ["Generic billing", "actual"]]) {
    send("POST", "/migrations", { body: { name, source_id: source.id, mappings, mode } });
    tasks.splice(0).forEach((task) => task());
  }
}
