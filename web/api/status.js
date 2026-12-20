const { send, setupProblem, same, loggedIn, statusKey, lock, unlock } = require("../lib/session");
const { saveStatus, loadStatus, GitHubError } = require("../lib/github");

const STATES = ["running", "blocked", "quiet", "settings"];
const NUMBERS = ["again", "waiting", "hour", "day", "pace", "replies", "deadline", "failed"];

// GET is the dashboard asking. POST is the server telling, with its own key.
module.exports = async (req, res) => {
  if (!["GET", "POST"].includes(req.method)) return send(res, 405, { error: "Not allowed." });
  const problem = setupProblem();
  if (problem) return send(res, 500, { error: problem });
  if (!process.env.GITHUB_TOKEN) return send(res, 400, { error: "Add your GitHub token first. The Set up page shows how." });
  try {
    if (req.method === "GET") {
      if (!loggedIn(req)) return send(res, 401, { error: "Log in first." });
      return send(res, 200, { status: unlock(await loadStatus()), key: statusKey() });
    }
    const key = String(req.headers.authorization || "").replace(/^Bearer /, "");
    if (!same(key, statusKey())) return send(res, 401, { error: "That key isn't right." });
    if (!STATES.includes(req.body?.state) || !NUMBERS.every((name) => Number.isSafeInteger(req.body[name]) && req.body[name] >= 0))
      return send(res, 400, { error: "That isn't a status." });
    const status = { state: req.body.state, at: Math.floor(Date.now() / 1000) };
    for (const name of NUMBERS) status[name] = req.body[name];
    await saveStatus(lock(status));
    return send(res, 200, { saved: true });
  } catch (error) {
    if (error instanceof GitHubError) return send(res, 502, { error: error.message });
    console.error("Unexpected error:", error.name);
    return send(res, 500, { error: "Something went wrong. Try again in a minute." });
  }
};
