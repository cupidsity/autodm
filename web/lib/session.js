// Login sessions: a signed cookie, so there's no database to set up.
const crypto = require("node:crypto");

const COOKIE = "autodm_session";
const THIRTY_DAYS = 30 * 24 * 60 * 60;

function send(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(data));
}

function setupProblem() {
  if ((process.env.DASHBOARD_PASSWORD || "").length < 12)
    return "Set DASHBOARD_PASSWORD in Vercel to at least 12 characters, then redeploy.";
  if (!process.env.GITHUB_TOKEN) return "Set GITHUB_TOKEN in Vercel, then redeploy.";
  if (!/^[\w.-]+\/[\w.-]+$/.test(process.env.GITHUB_REPO || ""))
    return "Set GITHUB_REPO in Vercel, like yourname/autodm, then redeploy.";
  return null;
}

// Changing the password or the GitHub token logs everyone out.
function sign(text) {
  const key = crypto.createHash("sha256")
    .update(`${process.env.DASHBOARD_PASSWORD}\n${process.env.GITHUB_TOKEN}`).digest();
  return crypto.createHmac("sha256", key).update(text).digest("hex");
}

function same(a, b) {
  const hash = (text) => crypto.createHash("sha256").update(String(text)).digest();
  return crypto.timingSafeEqual(hash(a), hash(b));
}

function cookie(value, maxAge) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}

function start(res) {
  const expires = String(Math.floor(Date.now() / 1000) + THIRTY_DAYS);
  res.setHeader("Set-Cookie", cookie(`${expires}.${sign(expires)}`, THIRTY_DAYS));
}

function end(res) {
  res.setHeader("Set-Cookie", cookie("", 0));
}

function loggedIn(req) {
  const found = (req.headers.cookie || "").split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  const [expires, signature] = (found || "").slice(COOKIE.length + 1).split(".");
  return Boolean(expires && signature && same(signature, sign(expires))
    && Number(expires) > Date.now() / 1000);
}

// Changes must come from the dashboard itself, not from another website.
function fromThisSite(req) {
  try {
    return new URL(req.headers.origin).host === req.headers.host;
  } catch {
    return false;
  }
}

module.exports = { send, setupProblem, same, start, end, loggedIn, fromThisSite };
