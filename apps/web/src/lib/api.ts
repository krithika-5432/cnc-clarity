/**
 * Typed API client generated from the FastAPI OpenAPI schema (packages/api-schema).
 *
 * - Same-origin requests (cookies sent automatically; tokens are HttpOnly and never touch JS).
 * - CSRF double-submit header on unsafe methods.
 * - One transparent refresh attempt when the access token has expired.
 * - No mock fallback: failures surface as ApiError.
 */
import createClient, { type Middleware } from "openapi-fetch";
import type { paths } from "@api-schema";

export const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "/api/v1";
const ORIGIN_BASE = API_BASE.replace(/\/api\/v1$/, "");

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.split("=").slice(1).join("=")) : null;
}

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function withCsrf(init: RequestInit = {}): RequestInit {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  if (UNSAFE.has(method)) {
    const token = readCookie("cc_csrf");
    if (token) headers.set("x-csrf-token", token);
  }
  return { ...init, headers, credentials: "same-origin" };
}

let refreshing: Promise<boolean> | null = null;

export async function refreshSession(): Promise<boolean> {
  refreshing ??= fetch(`${API_BASE}/auth/refresh`, { method: "POST", credentials: "same-origin" })
    .then((r) => r.ok)
    .catch(() => false)
    .finally(() => {
      setTimeout(() => (refreshing = null), 0);
    });
  return refreshing;
}

async function toError(res: Response): Promise<ApiError> {
  let code = "http_error";
  let message = res.status === 0 ? "Cannot reach the API." : `Request failed (${res.status}).`;
  let details: unknown;
  try {
    const body = (await res.clone().json()) as { error?: { code?: string; message?: string; details?: unknown } };
    if (body.error) {
      code = body.error.code ?? code;
      message = body.error.message ?? message;
      details = body.error.details;
    }
  } catch {
    // No structured API error body: the proxy could not reach the API (or it crashed).
    if (res.status >= 500) message = "The CNC Clarity API is not reachable. Check that the API service is running.";
    code = res.status >= 500 ? "api_unreachable" : code;
  }
  return new ApiError(res.status, code, message, details);
}

/** fetch wrapper used by the generated client and by non-JSON endpoints (CSV, PNG, SSE, uploads). */
export async function apiFetch(input: string, init: RequestInit = {}, retry = true): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(input.startsWith("http") ? input : `${API_BASE}${input}`, withCsrf(init));
  } catch {
    throw new ApiError(0, "network_error", "Cannot reach the CNC Clarity API. Check that the API is running.");
  }
  if (res.status === 401 && retry && !input.includes("/auth/")) {
    if (await refreshSession()) return apiFetch(input, init, false);
  }
  if (!res.ok) throw await toError(res);
  return res;
}

const middleware: Middleware = {
  async onRequest({ request }) {
    if (UNSAFE.has(request.method)) {
      const token = readCookie("cc_csrf");
      if (token) request.headers.set("x-csrf-token", token);
    }
    return request;
  },
};

export const client = createClient<paths>({
  baseUrl: ORIGIN_BASE,
  credentials: "same-origin",
  fetch: async (req: Request) => {
    let res = await fetch(req.clone());
    if (res.status === 401 && !req.url.includes("/auth/") && (await refreshSession())) {
      res = await fetch(req);
    }
    return res;
  },
});
client.use(middleware);

/** Unwrap an openapi-fetch result or throw ApiError. */
export async function unwrap<T>(p: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<T> {
  let result: { data?: T; error?: unknown; response: Response };
  try {
    result = await p;
  } catch {
    throw new ApiError(0, "network_error", "Cannot reach the CNC Clarity API. Check that the API is running.");
  }
  if (!result.response.ok) throw await toError(result.response);
  return result.data as T;
}

/** JSON helper for endpoints typed as free-form objects in the OpenAPI schema. */
export async function getJson<T>(path: string, params?: Record<string, unknown>): Promise<T> {
  const qs = params ? toQuery(params) : "";
  const res = await apiFetch(`${path}${qs}`);
  return (await res.json()) as T;
}

export async function sendJson<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await apiFetch(path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export function toQuery(params: Record<string, unknown>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === "") continue;
    if (Array.isArray(v)) v.forEach((x) => sp.append(k, String(x)));
    else sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : "";
}

export interface SSEEvent {
  event: string;
  data: unknown;
}

/** POST with a streamed Server-Sent Events response (EventSource cannot POST). */
export async function postSSE(path: string, body: unknown, onEvent: (e: SSEEvent) => void, signal: AbortSignal) {
  const res = await apiFetch(path, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "text/event-stream" },
    body: JSON.stringify(body),
    signal,
  });
  const reader = res.body?.getReader();
  if (!reader) throw new ApiError(500, "stream_error", "Streaming is not supported by this browser.");
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf("\n\n")) >= 0) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      let event = "message";
      const data: string[] = [];
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7);
        else if (line.startsWith("data: ")) data.push(line.slice(6));
      }
      if (data.length) onEvent({ event, data: JSON.parse(data.join("\n")) });
    }
  }
}
