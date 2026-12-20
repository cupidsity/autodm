const { send, setupProblem, same, start, end, doorOpen, fromThisSite } = require("../lib/session");

module.exports = async (req, res) => {
  if (!["POST", "DELETE"].includes(req.method)) return send(res, 405, { error: "Not allowed." });
  if (!fromThisSite(req)) return send(res, 403, { error: "Open the dashboard and try again." });
  if (req.method === "DELETE") {
    end(res);
    return send(res, 200, { ok: true });
  }
  if (!doorOpen(req)) return send(res, 403, { error: "This address is closed. Log in on your own admin page." });
  const problem = setupProblem();
  if (problem) return send(res, 500, { error: problem });
  if (!same(req.body?.password ?? "", process.env.DASHBOARD_PASSWORD)) {
    await new Promise((done) => setTimeout(done, 1500)); // slows down guessing
    return send(res, 401, { error: "That password isn't right." });
  }
  start(res);
  return send(res, 200, { ok: true });
};
