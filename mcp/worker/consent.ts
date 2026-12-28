// Consent screen = the shared access-password gate.
//
// GET  /authorize renders the form bound to this browser by the provider's
//      consent handle (cookie + one-time handle, no CSRF token of our own).
// POST /authorize verifies the password, then issues the authorization code for
//      the shared member identity.
import type { AuthRequest, ConsentTransaction } from '@cloudflare/workers-oauth-provider';
import type { Env } from './index.ts';

const MAX_ATTEMPTS = 10;
const WINDOW_SECONDS = 60;

export async function handleConsent(
  request: Request,
  env: Env,
  _ctx: ExecutionContext
): Promise<Response> {
  const helpers = env.OAUTH_PROVIDER;

  if (request.method === 'GET') {
    const authRequest = await helpers.parseAuthRequest(request);
    const consent = await helpers.beginConsent(authRequest);
    return form(authRequest, consent, null);
  }
  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, POST' } });
  }

  const rate = await rateLimit(request, env);
  if (!rate.allowed) {
    return new Response('Too many attempts. Try again later.', {
      status: 429,
      headers: {
        'content-type': 'text/plain; charset=utf-8',
        'retry-after': String(rate.retryAfter),
        'cache-control': 'no-store',
      },
    });
  }

  const body = await request.formData();
  const password = String(body.get('password') ?? '');
  const handle = String(body.get('handle') ?? '');
  const authRequest = await helpers.parseAuthRequest(request);

  if (!(await verifyAccessPassword(env, password))) {
    // Consume nothing: the old handle stays bound to this browser, but we mint a
    // fresh one so a stolen page cannot be replayed.
    const consent = await helpers.beginConsent(authRequest);
    return form(authRequest, consent, 'That password was not accepted.', 401);
  }

  const approved = await helpers.approveConsent(request, handle, { scope: authRequest.scope });
  const memberId = env.MCP_MEMBER_ID || 'cisa-team';
  const { redirectTo } = await helpers.completeAuthorization({
    request: approved.request,
    userId: memberId,
    metadata: { source: 'access-password' },
    scope: approved.request.scope,
    props: { member: memberId },
  });

  const headers = new Headers(approved.headers);
  headers.set('location', redirectTo);
  return new Response(null, { status: 302, headers });
}

// Fixed-window, per-IP rate limit for POST /authorize. Counters live in the
// existing OAUTH_KV namespace with a short TTL, keyed by a one-way hash of the
// client IP so raw addresses are never stored.
async function rateLimit(
  request: Request,
  env: Env
): Promise<{ allowed: boolean; retryAfter: number }> {
  const kv = env.OAUTH_KV;
  if (!kv) return { allowed: true, retryAfter: 0 };

  const now = Math.floor(Date.now() / 1000);
  const windowStart = now - (now % WINDOW_SECONDS);
  const retryAfter = windowStart + WINDOW_SECONDS - now;
  const ipHash = await hashIp(clientIp(request));
  const key = `ratelimit:authorize:POST:${ipHash}:${windowStart}`;

  let count = 0;
  try {
    const raw = await kv.get(key);
    count = Number.parseInt(raw ?? '0', 10);
    if (!Number.isFinite(count) || count < 0) count = 0;
  } catch {
    // An unavailable KV should not lock members out of connecting.
    return { allowed: true, retryAfter: 0 };
  }

  if (count >= MAX_ATTEMPTS) {
    return { allowed: false, retryAfter };
  }

  try {
    await kv.put(key, String(count + 1), {
      expirationTtl: Math.max(WINDOW_SECONDS * 2, 60),
    });
  } catch {
    // Best-effort counting; still answer the request.
  }
  return { allowed: true, retryAfter: 0 };
}

async function hashIp(ip: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip));
  return Array.from(new Uint8Array(digest).slice(0, 16), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

function clientIp(request: Request): string {
  const direct = request.headers.get('CF-Connecting-IP');
  if (direct) return direct.trim();
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  return 'unknown';
}

/**
 * Compares SHA-256 digests so the comparison is constant-time and does not leak
 * the password length. An unset secret never matches.
 */
async function verifyAccessPassword(env: Env, password: string): Promise<boolean> {
  const expected = env.MCP_ACCESS_PASSWORD;
  if (!expected || !password) return false;

  const encoder = new TextEncoder();
  const [provided, wanted] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(password)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  const a = new Uint8Array(provided);
  const b = new Uint8Array(wanted);
  let difference = 0;
  for (let index = 0; index < a.length; index++) difference |= a[index] ^ b[index];
  return difference === 0;
}

function form(
  authRequest: AuthRequest,
  consent: ConsentTransaction,
  error: string | null,
  status = 200
): Response {
  const client = hostnameOf(authRequest.redirectUri);
  const headers = new Headers(consent.headers);
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set(
    'content-security-policy',
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
  );
  headers.set('x-frame-options', 'DENY');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'no-referrer');
  headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  headers.set('cache-control', 'no-store');
  return new Response(page(client, consent.handle, error), { status, headers });
}

function hostnameOf(uri: string): string {
  try {
    return new URL(uri).hostname;
  } catch {
    return 'the requesting app';
  }
}

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

function page(client: string, handle: string, error: string | null): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect Claude to the CISA Campus Work Tracker</title>
<style>
  :root { color-scheme: dark; }
  body { margin:0; min-height:100vh; display:grid; place-items:center; background:#0f1115; color:#e8eaf0;
         font:15px/1.6 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { width:min(24rem, calc(100vw - 3rem)); padding:2.25rem; background:#151821;
         border:1px solid #242938; border-radius:14px; }
  h1 { font-size:1.1rem; letter-spacing:-0.01em; margin:0 0 .35rem; }
  p { color:#9aa2b1; margin:0 0 1.25rem; font-size:.9rem; }
  label { display:block; font-size:.72rem; letter-spacing:.1em; text-transform:uppercase; color:#7d8595; margin-bottom:.4rem; }
  input[type=password] { width:100%; box-sizing:border-box; padding:.65rem .75rem; border-radius:8px;
         border:1px solid #2c3242; background:#0f1115; color:#e8eaf0; font:inherit; }
  input[type=password]:focus { outline:2px solid #5b8cff; outline-offset:1px; border-color:transparent; }
  .err { color:#ff9a9a; font-size:.85rem; margin:.75rem 0 0; }
  button { margin-top:1.25rem; width:100%; padding:.7rem 1rem; border:0; border-radius:8px;
         background:#5b8cff; color:#0b0d12; font:600 .9rem/1 inherit; cursor:pointer; }
  button:hover { background:#7aa2ff; }
  .fine { color:#69707f; font-size:.75rem; margin:1rem 0 0; }
</style>
</head>
<body>
<main>
  <h1>Connect Claude to the work tracker</h1>
  <p><strong>${esc(client)}</strong> is asking to read and update the CISA campus work tracker: people,
     interactions, to-dos, gatherings, prayers, coordination docs and the legacy notes archive.</p>
  <form method="post">
    <input type="hidden" name="handle" value="${esc(handle)}">
    <label for="password">Access password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
    ${error ? `<p class="err">${esc(error)}</p>` : ''}
    <button type="submit">Connect</button>
  </form>
  <p class="fine">Claude can read the tracker and write new people, interactions and to-dos. Every write is logged.</p>
</main>
</body>
</html>`;
}
