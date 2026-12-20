const { send, setupProblem, loggedIn, statusKey } = require("../lib/session");
const { repository } = require("../lib/github");

// what the "Set up" page needs to fill in its links and the server command
module.exports = async (req, res) => {
  if (req.method !== "GET") return send(res, 405, { error: "Not allowed." });
  const problem = setupProblem();
  if (problem) return send(res, 500, { error: problem });
  if (!loggedIn(req)) return send(res, 401, { error: "Log in first." });
  return send(res, 200, { repo: repository(), hasToken: Boolean(process.env.GITHUB_TOKEN), statusKey: statusKey() });
};
