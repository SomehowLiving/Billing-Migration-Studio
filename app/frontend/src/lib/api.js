import axios from "axios";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL || "";
export const API_BASE = `${BACKEND_URL}/api`;

/** Built without a backend URL: src/demo answers the API calls inside the browser. */
export const IS_DEMO = !BACKEND_URL;

export const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
  ...(IS_DEMO && {
    adapter: async (config) => (await import("../demo/adapter.js")).demoAdapter(config),
  }),
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error?.response?.status === 401) {
      error.silent = true;
    }
    return Promise.reject(error);
  },
);

export function formatApiError(err) {
  const detail = err?.response?.data?.detail;
  if (detail == null) return err?.message || "Something went wrong";
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail))
    return detail.map((e) => (e?.msg ? e.msg : JSON.stringify(e))).join(" ");
  if (detail?.msg) return detail.msg;
  return String(detail);
}
