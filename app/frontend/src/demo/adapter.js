// Lets the page's axios instance talk to the in-browser backend: turns an axios
// request into a plain one, and the plain answer into an axios response.
import { AxiosError, AxiosHeaders } from "axios";
import { createApp } from "./routes.js";
import { createStore } from "./store.js";
import { seed } from "./seed.js";

// Reading window.localStorage itself throws when the browser blocks storage.
function browserStorage(name) {
  try {
    return window[name];
  } catch {
    return null;
  }
}

/** Signing out lasts for this tab; a new visit opens the dashboard again. */
function tabSession() {
  const KEY = "billing-migration-demo:signed-out";
  const storage = browserStorage("sessionStorage");
  let signedOut = false;
  try {
    signedOut = storage?.getItem(KEY) === "1";
  } catch {
    // Kept in memory only.
  }
  return {
    isSignedOut: () => signedOut,
    setSignedOut(value) {
      signedOut = value;
      try {
        if (value) storage?.setItem(KEY, "1");
        else storage?.removeItem(KEY);
      } catch {
        // Kept in memory only.
      }
    },
  };
}

function start() {
  const store = createStore(browserStorage("localStorage"));
  if (!store.read()) seed(store);
  return createApp({ store, session: tabSession() });
}

let handle = null;

async function toRequest(config) {
  const request = { method: (config.method || "get").toUpperCase(), path: config.url };
  if (config.data instanceof FormData) {
    const file = config.data.get("file");
    if (file) request.file = { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
  } else if (typeof config.data === "string") {
    request.body = JSON.parse(config.data);
  }
  return request;
}

export async function demoAdapter(config) {
  const request = await toRequest(config);
  handle = handle || start();
  const { status, headers, body } = handle(request);
  const response = {
    data: config.responseType === "blob" ? new Blob([body], { type: headers["content-type"] }) : body,
    status,
    statusText: "",
    headers: new AxiosHeaders(headers),
    config,
    request: null,
  };
  if (config.validateStatus(status)) return response;
  throw new AxiosError(
    `Request failed with status code ${status}`,
    status < 500 ? AxiosError.ERR_BAD_REQUEST : AxiosError.ERR_BAD_RESPONSE,
    config,
    null,
    response,
  );
}
