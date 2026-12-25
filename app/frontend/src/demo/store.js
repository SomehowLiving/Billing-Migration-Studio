// The demo's "database": one object kept in memory and copied to localStorage
// after each change, so a reload keeps the visitor's work. If storage is
// blocked or full the demo carries on in memory.

const VERSION = 1; // Raise when the shape changes: older saved data is then dropped.
const DATA_KEY = "billing-migration-demo";
const REVISION_KEY = `${DATA_KEY}:revision`;

export const emptyDb = () => ({
  users: [], currentUserId: null, sources: [], mappings: [], runs: [], records: [], logs: [],
  customers: [], subscriptions: [], contracts: [], projects: [],
});

// JSON has no NaN or Infinity, but an amount read from a CSV can be either.
const pack = (key, value) => (
  typeof value === "number" && !Number.isFinite(value) ? { $number: String(value) } : value
);
const unpack = (key, value) => (
  value && typeof value === "object" && typeof value.$number === "string" ? Number(value.$number) : value
);

/** `storage` is window.localStorage, or null to stay in memory. */
export function createStore(storage) {
  let db = null;
  let revision = null;

  const attempt = (action) => {
    try {
      return storage ? action() : null;
    } catch {
      return null;
    }
  };

  return {
    /** The current data, or null when there is none yet. */
    read() {
      // Another tab may have saved since: a share link opens in a new one.
      const saved = attempt(() => storage.getItem(REVISION_KEY));
      if (saved !== null && saved !== revision) {
        const data = attempt(() => JSON.parse(storage.getItem(DATA_KEY), unpack));
        if (data && data.version === VERSION) db = data.db;
        revision = saved;
      }
      return db;
    },
    write(next) {
      db = next;
      attempt(() => {
        storage.setItem(DATA_KEY, JSON.stringify({ version: VERSION, db }, pack));
        const mark = `${Date.now()}-${Math.random()}`;
        storage.setItem(REVISION_KEY, mark);
        revision = mark;
      });
    },
  };
}
