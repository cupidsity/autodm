// The dashboard's API, as one Cloudflare Worker. Everything that isn't /api/ is served from
// public/ by the ASSETS binding. Same two endpoints and rules as the Vercel functions in ../api,
// which stay in place until this is live and the move is done (cupid-platform#49).
import { json, setupProblem, same, startCookie, endCookie, loggedIn, fromThisSite } from "./session.mjs";
import { cleanRules, cleanReplies, RuleError } from "./rules.mjs";
import { load, save, GitHubError } from "./github.mjs";

const readJson = async (request) => {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
};

async function handleLogin(request, env) {
  if (!["POST", "DELETE"].includes(request.method)) return json(405, { error: "Not allowed." });
  if (!fromThisSite(request)) return json(403, { error: "Open the dashboard and try again." });
  if (request.method === "DELETE") return json(200, { ok: true }, { "Set-Cookie": endCookie() });

  const problem = setupProblem(env);
  if (problem) return json(500, { error: problem });

  const body = await readJson(request);
  if (!(await same(body?.password ?? "", env.DASHBOARD_PASSWORD))) {
    await new Promise((done) => setTimeout(done, 1500)); // slows down guessing
    return json(401, { error: "That password isn't right." });
  }
  return json(200, { ok: true }, { "Set-Cookie": await startCookie(env) });
}

const shown = (config) => ({ rules: config.rules || [], replies: config.public_replies || [] });

async function handlePosts(request, env) {
  if (!["GET", "PUT"].includes(request.method)) return json(405, { error: "Not allowed." });
  const problem = setupProblem(env);
  if (problem) return json(500, { error: problem });
  if (!(await loggedIn(request, env))) return json(401, { error: "Log in first." });

  try {
    const { config, sha } = await load(env);
    if (request.method === "GET") return json(200, { ...shown(config), sha });

    if (!fromThisSite(request)) return json(403, { error: "Open the dashboard and try again." });
    const body = await readJson(request);
    if (body?.sha !== sha)
      return json(409, { error: "Your posts or replies were changed somewhere else. Reload the page, then make your change again." });
    const next = { ...config };
    if (body.rules !== undefined) next.rules = cleanRules(body.rules);
    if (body.replies !== undefined) next.public_replies = cleanReplies(body.replies);
    const newSha = await save(next, sha, env);
    return json(200, { ...shown(next), sha: newSha });
  } catch (error) {
    if (error instanceof RuleError) return json(400, { error: error.message });
    if (error instanceof GitHubError) return json(error.status || 502, { error: error.message });
    return json(500, { error: "Something went wrong. Try again in a minute." });
  }
}

async function handleSetup(request, env) {
  const problem = setupProblem(env);
  if (problem) return json(500, { error: problem });
  if (!(await loggedIn(request, env))) return json(401, { error: "Log in first." });
  return json(200, { repo: env.GITHUB_REPO, hasToken: Boolean(env.GITHUB_TOKEN) });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/login") return handleLogin(request, env);
    if (pathname === "/api/posts") return handlePosts(request, env);
    if (pathname === "/api/setup") return handleSetup(request, env);
    // the checks in ../lib/checks.js haven't been ported, so the Set up page offers to skip them here
    if (pathname === "/api/check") return json(400, { error: "This check only works on the Vercel version. You can skip it." });
    if (pathname.startsWith("/api/")) return json(404, { error: "Not found." });
    return env.ASSETS.fetch(request);
  },
};
