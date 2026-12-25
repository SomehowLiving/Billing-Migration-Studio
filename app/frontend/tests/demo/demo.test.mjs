// Run with: npm run test:demo
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { createApp } from "../../src/demo/routes.js";
import { SAMPLES } from "../../src/demo/samples.js";
import { seed } from "../../src/demo/seed.js";
import { createStore } from "../../src/demo/store.js";
import { playDemo, readExample } from "./play-demo.mjs";

// Recorded from app/backend (FastAPI, SQLite) with scenario.mjs. Bodies over
// 1,000 characters are kept as a SHA-256 of their JSON.
const recorded = JSON.parse(fs.readFileSync(new URL("./backend-answers.json", import.meta.url), "utf8"));

function shorten(body) {
  const text = JSON.stringify(body);
  return text.length > 1000 ? `sha256 ${createHash("sha256").update(text).digest("hex")}` : body;
}

test("answers every request like the Python backend", async () => {
  const answers = await playDemo();
  assert.equal(answers.length, recorded.length);
  answers.forEach(([step, status, body], i) => {
    const where = `request ${i}: ${step}\n${JSON.stringify(body)}`;
    assert.deepEqual([step, status, shorten(body)], recorded[i], where);
  });
});

function fakeStorage(limit = Infinity) {
  const items = new Map();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      if (value.length > limit) throw new Error("QuotaExceededError");
      items.set(key, value);
    },
  };
}

function open(storage) {
  const store = createStore(storage);
  if (!store.read()) seed(store);
  const handle = createApp({ store, defer: (task) => task() });
  return (method, path, body) => JSON.parse(handle({ method, path, body }).body);
}

test("starts signed in, with data made from the example files", () => {
  for (const [name, text] of Object.entries(SAMPLES)) {
    assert.deepEqual(new TextEncoder().encode(text), readExample(name));
  }
  const send = open(fakeStorage());
  assert.equal(send("GET", "/auth/session").authenticated, true);
  const stats = send("GET", "/dashboard/stats");
  assert.deepEqual(
    [stats.sources, stats.total_runs, stats.completed, stats.customers_migrated],
    [3, 2, 2, 3],
  );
  assert.deepEqual(stats.recent_runs.map((r) => r.mode), ["actual", "dry_run"]);
  assert.equal(send("GET", "/mappings").length, 1);
});

test("keeps work across a reload and shares it between tabs", () => {
  const storage = fakeStorage();
  const first = open(storage);
  const second = open(storage);
  const project = first("POST", "/onboarding/projects", { name: "P", customer_name: "C" });
  assert.equal(second("GET", `/onboarding/public/${project.share_token}`).name, "P");
  second("POST", "/sources/stripe?limit=3");
  assert.equal(first("GET", "/sources").length, 4);
  assert.equal(open(storage)("GET", "/sources").length, 4);
});

test("drops data saved by another version", () => {
  const storage = fakeStorage();
  storage.setItem("billing-migration-demo", JSON.stringify({ version: 0, db: {} }));
  storage.setItem("billing-migration-demo:revision", "old");
  assert.equal(open(storage)("GET", "/sources").length, 3);
});

test("works when storage is full, blocked or missing", () => {
  const blocked = { getItem() { throw new Error("SecurityError"); }, setItem() { throw new Error("SecurityError"); } };
  for (const storage of [fakeStorage(100), blocked, null]) {
    const send = open(storage);
    send("POST", "/sources/internal");
    assert.equal(send("GET", "/sources").length, 4);
  }
});

test("accepts any sign-in and never stores the password", () => {
  const storage = fakeStorage();
  const send = open(storage);
  send("POST", "/auth/logout");
  assert.deepEqual(send("GET", "/auth/session"), { authenticated: false, user: null });
  send("POST", "/auth/register", { email: "new@example.com", name: "New", password: "secret-words" });
  send("POST", "/auth/login", { email: "other@example.com", password: "secret-words" });
  assert.equal(send("GET", "/auth/me").email, "other@example.com");
  assert.ok(![...storage.items.values()].join().includes("secret-words"));
});
