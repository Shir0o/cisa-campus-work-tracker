interface Env {
  BACKEND_API_URL?: string;
  /** Shared with Cloud Run, so the backend can believe X-Client-IP. */
  PROXY_SHARED_SECRET?: string;
}

type PagesFunction<Env = any> = (context: {
  request: Request;
  env: Env;
  params?: Record<string, string | string[]>;
  waitUntil?: (promise: Promise<any>) => void;
  next?: (input?: RequestInfo, init?: RequestInit) => Promise<Response>;
  data?: Record<string, any>;
}) => Promise<Response> | Response;

// Only the production and QA Pages origins may call this proxy cross-origin.
const ALLOWED_ORIGINS = new Set([
  "https://cisa-campus-work-tracker.pages.dev",
  "https://cisa-campus-work-tracker-qa.pages.dev",
]);

function allowedOrigin(request: Request): string | null {
  const origin = request.headers.get("origin");
  return origin && ALLOWED_ORIGINS.has(origin) ? origin : null;
}

function responseCorsHeaders(origin: string | null): Record<string, string> {
  if (!origin) return {};
  return { "Access-Control-Allow-Origin": origin, Vary: "Origin" };
}

export const onRequest: PagesFunction<Env> = async (context) => {
  const { request, env } = context;
  const url = new URL(request.url);

  // Paths only: a query string can carry a secret (a guest link's `key`).
  console.log(`[CF Proxy] Intercepted request: ${request.method} "${url.pathname}"`);

  // Establish Backend Destination Host on GCP Cloud Run
  const backendBaseUrl = env.BACKEND_API_URL || "https://campus-hub-backend-d2h5m26nrq-wl.a.run.app";
  const targetUrl = new URL(url.pathname + url.search, backendBaseUrl);

  console.log(`[CF Proxy] Forwarding to: "${targetUrl.origin}${targetUrl.pathname}"`);

  const origin = allowedOrigin(request);

  // Handle HTTP OPTIONS preflight request for allowed cross-origin callers.
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...responseCorsHeaders(origin),
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With, X-Sync-Token, X-Twilio-Signature, X-Signature-Ed25519, X-Quick-Add-Key",
        "Access-Control-Max-Age": "86400",
      },
    });
  }

  // Clone headers and include CF client IP
  const headers = new Headers(request.headers);
  headers.set("X-Forwarded-Host", url.host);
  headers.set("X-Forwarded-Proto", url.protocol.replace(":", ""));
  headers.set("X-Forwarded-For", request.headers.get("cf-connecting-ip") || "");
  // The visitor's address for the backend's rate limits, vouched for by the
  // shared secret. Whatever a caller sent in these headers is replaced.
  headers.set("X-Client-IP", request.headers.get("cf-connecting-ip") || "");
  if (env.PROXY_SHARED_SECRET) {
    headers.set("X-Proxy-Secret", env.PROXY_SHARED_SECRET);
  } else {
    headers.delete("X-Proxy-Secret");
  }

  // Request Body Forwarding for POST/PUT requests
  let body: ArrayBuffer | null = null;
  if (!["GET", "HEAD"].includes(request.method)) {
    body = await request.arrayBuffer();
  }

  try {
    const backendResponse = await fetch(targetUrl.toString(), {
      method: request.method,
      headers: headers,
      body: body,
      redirect: "manual",
    });

    const responseHeaders = new Headers(backendResponse.headers);
    responseHeaders.set("X-Proxied-By", "Cloudflare-Pages-Function-Proxy");
    // Never let the backend's own CORS policy through: this proxy owns it.
    responseHeaders.delete("access-control-allow-origin");
    for (const [name, value] of Object.entries(responseCorsHeaders(origin))) {
      if (name === "Vary") responseHeaders.append("Vary", value);
      else responseHeaders.set(name, value);
    }

    // Strip transport and content transformation headers to prevent Safari EOF error
    // when streaming decompressed response bodies back to the browser.
    responseHeaders.delete("content-length");
    responseHeaders.delete("content-encoding");
    responseHeaders.delete("transfer-encoding");
    responseHeaders.delete("connection");

    return new Response(backendResponse.body, {
      status: backendResponse.status,
      statusText: backendResponse.statusText,
      headers: responseHeaders,
    });
  } catch (err: any) {
    console.error("[CF Proxy] Failed to fetch: ", err);
    return new Response(
      JSON.stringify({
        success: false,
        source: "cloudflare-pages-proxy",
        error: "Gateway Request failure",
        message: "The proxy was unable to route request to the backend server.",
        details: "An internal network or gateway error occurred while connecting to the backend server.",
      }),
      {
        status: 502,
        headers: {
          "Content-Type": "application/json",
          ...responseCorsHeaders(origin),
        },
      }
    );
  }
};
