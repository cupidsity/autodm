// Login sessions: a signed cookie, so there's no database to set up.
// Ported from ../lib/session.js to the Workers runtime: WebCrypto instead of node:crypto,
// a Response instead of (req, res), and env instead of process.env. Keep the two in step.
const COOKIE = "autodm_session";
const THIRTY_DAYS = 30 * 24 * 60 * 60;
const bytes = new TextEncoder();

export function json(status, data, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}

export function setupProblem(env) {
  if ((env.DASHBOARD_PASSWORD || "").length < 12)
    return "Set DASHBOARD_PASSWORD to at least 12 characters, then redeploy.";
  if (!env.GITHUB_TOKEN) return "Set GITHUB_TOKEN, then redeploy.";
  if (!/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPO || ""))
    return "Set GITHUB_REPO, like yourname/autodm, then redeploy.";
  return null;
}

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");

// Changing the password or the GitHub token logs everyone out.
async function sign(text, env) {
  const material = await crypto.subtle.digest("SHA-256", bytes.encode(`${env.DASHBOARD_PASSWORD}\n${env.GITHUB_TOKEN}`));
  const key = await crypto.subtle.importKey("raw", material, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, bytes.encode(text)));
}

// constant-time compare, by comparing the fixed-length SHA-256 of each side
export async function same(a, b) {
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", bytes.encode(String(a))),
    crypto.subtle.digest("SHA-256", bytes.encode(String(b))),
  ]);
  const x = new Uint8Array(ha);
  const y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i += 1) diff |= x[i] ^ y[i];
  return diff === 0;
}

const cookie = (value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

export async function startCookie(env) {
  const expires = String(Math.floor(Date.now() / 1000) + THIRTY_DAYS);
  return cookie(`${expires}.${await sign(expires, env)}`, THIRTY_DAYS);
}

export const endCookie = () => cookie("", 0);

export async function loggedIn(request, env) {
  const found = (request.headers.get("cookie") || "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  const [expires, signature] = (found || "").slice(COOKIE.length + 1).split(".");
  if (!expires || !signature || Number(expires) <= Date.now() / 1000) return false;
  return same(signature, await sign(expires, env));
}

// Changes must come from the dashboard itself, not from another website.
export function fromThisSite(request) {
  // the same shortcut as in ../lib/session.js, for when another site shows the dashboard under a path
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite) return fetchSite === "same-origin";
  try {
    return new URL(request.headers.get("origin")).host === new URL(request.url).host;
  } catch {
    return false;
  }
}
