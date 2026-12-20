const { send, setupProblem, loggedIn, fromThisSite } = require("../lib/session");
const { cleanRules, cleanReplies, cleanGreetings, checkFit, RuleError } = require("../lib/rules");
const { load, save, GitHubError } = require("../lib/github");

const shown = (config) => ({
  rules: config.rules || [], replies: config.public_replies || [], greetings: config.dm_greetings || [],
  setupDone: config.setup_done !== false, // a new copy starts with false. older ones don't have it
});

module.exports = async (req, res) => {
  if (!["GET", "PUT"].includes(req.method)) return send(res, 405, { error: "Not allowed." });
  const problem = setupProblem();
  if (problem) return send(res, 500, { error: problem });
  if (!loggedIn(req)) return send(res, 401, { error: "Log in first." });
  if (!process.env.GITHUB_TOKEN) return send(res, 400, { error: "Add your GitHub token first. The Set up page shows how." });
  try {
    const { config, sha } = await load();
    if (req.method === "GET") return send(res, 200, { ...shown(config), sha });

    if (!fromThisSite(req)) return send(res, 403, { error: "Open the dashboard and try again." });
    if (req.body?.sha !== sha)
      return send(res, 409, { error: "Your posts or replies were changed somewhere else. Reload the page, then make your change again." });
    const next = { ...config };
    if (req.body.rules !== undefined) next.rules = cleanRules(req.body.rules);
    if (req.body.replies !== undefined) next.public_replies = cleanReplies(req.body.replies);
    if (req.body.greetings !== undefined) next.dm_greetings = cleanGreetings(req.body.greetings, next.rules || []);
    else if (req.body.rules !== undefined) checkFit(next.rules, next.dm_greetings || []);
    if (req.body.setupDone === true) next.setup_done = true;
    const newSha = await save(next, sha);
    return send(res, 200, { ...shown(next), sha: newSha });
  } catch (error) {
    if (error instanceof RuleError) return send(res, 400, { error: error.message });
    if (error instanceof GitHubError) return send(res, error.status || 502, { error: error.message });
    console.error("Unexpected error:", error.name);
    return send(res, 500, { error: "Something went wrong. Try again in a minute." });
  }
};
