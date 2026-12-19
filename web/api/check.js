const { send, setupProblem, loggedIn, fromThisSite } = require("../lib/session");
const { CheckError, checks } = require("../lib/checks");
const { GitHubError } = require("../lib/github");

module.exports = async (req, res) => {
  if (req.method !== "POST") return send(res, 405, { error: "Not allowed." });
  const problem = setupProblem();
  if (problem) return send(res, 500, { error: problem });
  if (!loggedIn(req)) return send(res, 401, { error: "Log in first." });
  if (!fromThisSite(req)) return send(res, 403, { error: "Open the dashboard and try again." });
  const name = String(req.body?.check || "");
  if (!Object.hasOwn(checks, name)) return send(res, 400, { error: "That isn't something to check." });
  try {
    const message = await checks[name]({ token: req.body.token, code: req.body.code, host: req.headers.host });
    return send(res, 200, { message });
  } catch (error) {
    if (error instanceof CheckError || error instanceof GitHubError) return send(res, 400, { error: error.message });
    console.error("Unexpected error:", error.name);
    return send(res, 500, { error: "Something went wrong. Try again in a minute." });
  }
};
