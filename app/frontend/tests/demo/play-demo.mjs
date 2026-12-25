// Plays the scenario against the in-browser backend.
import fs from "node:fs";
import { createApp } from "../../src/demo/routes.js";
import { createStore, emptyDb } from "../../src/demo/store.js";
import { play } from "./scenario.mjs";

export const readExample = (name) => (
  new Uint8Array(fs.readFileSync(new URL(`../../../examples/${name}`, import.meta.url)))
);

export function playDemo() {
  const store = createStore(null);
  store.write(emptyDb());
  const tasks = [];
  let n = 0;
  const handle = createApp({
    store,
    defer: (task) => tasks.push(task),
    // The recorded backend had random.choice replaced by the same counter.
    choice: (options) => options[n++ % options.length],
  });
  return play({
    // Through JSON, as over the wire.
    send: async (method, path, { body, file }) => handle({
      method, path, file, body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)),
    }),
    settle: async () => tasks.splice(0).forEach((task) => task()),
    readExample,
  });
}
