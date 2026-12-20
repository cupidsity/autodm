// Settings live in config.json in your GitHub repo. The server pulls them from there.
const API = process.env.GITHUB_API || "https://api.github.com";

class GitHubError extends Error {}

// vercel fills in the last two by itself, so most people never set GITHUB_REPO
function repository() {
  const { GITHUB_REPO, VERCEL_GIT_REPO_OWNER, VERCEL_GIT_REPO_SLUG } = process.env;
  return GITHUB_REPO || `${VERCEL_GIT_REPO_OWNER || ""}/${VERCEL_GIT_REPO_SLUG || ""}`;
}

async function request(method, path, body) {
  const url = `${API}/repos/${repository()}${path}`;
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "autodm-dashboard",
      },
      body: body && JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new GitHubError("Couldn't reach GitHub. Try again in a minute.");
  }
  if (response.ok) return response.json();
  if (response.status === 409 || response.status === 422) {
    const conflict = new GitHubError("Your posts or replies were changed somewhere else. Reload the page, then make your change again.");
    conflict.status = 409;
    throw conflict;
  }
  if (response.status === 401) throw new GitHubError("GitHub rejected GITHUB_TOKEN. It may have expired, so make a new one.");
  if (response.status === 403 || response.status === 404)
    throw new GitHubError(method === "GET"
      ? "GitHub can't open your repo. Edit your token on GitHub and select this repo."
      : "GitHub won't let the dashboard save. Edit your token on GitHub: select this repo, and set Contents to Read and write.");
  throw new GitHubError(`GitHub had a problem (${response.status}). Try again in a minute.`);
}

const CONFIG = "/contents/config.json";
const branch = () => process.env.GITHUB_BRANCH || "main";

async function load() {
  const file = await request("GET", `${CONFIG}?ref=${encodeURIComponent(branch())}`);
  try {
    return { config: JSON.parse(Buffer.from(file.content, "base64").toString("utf8")), sha: file.sha };
  } catch {
    throw new GitHubError("config.json has a typo. Fix it on GitHub, then reload.");
  }
}

async function save(config, sha) {
  const saved = await request("PUT", CONFIG, {
    branch: branch(),
    message: "Update autodm from the dashboard",
    content: Buffer.from(`${JSON.stringify(config, null, 2)}\n`).toString("base64"),
    sha,
  });
  return saved.content.sha;
}

// The server's latest status, kept in the repo so there's no database to set up. It's a commit with
// no branch, so it never shows up in the history, and the server's git pull doesn't see it.
const STATUS = "autodm/status";

async function saveStatus(text) {
  const tree = await request("POST", "/git/trees", { tree: [{ path: "status", mode: "100644", type: "blob", content: text }] });
  const who = { name: "autodm", email: "autodm@localhost" };
  const { sha } = await request("POST", "/git/commits", { message: "autodm status", tree: tree.sha, parents: [], author: who });
  try {
    await request("PATCH", `/git/refs/${STATUS}`, { sha, force: true });
  } catch {
    await request("POST", "/git/refs", { ref: `refs/${STATUS}`, sha }); // the first time
  }
}

async function loadStatus() {
  let latest;
  try {
    latest = await request("GET", `/git/ref/${STATUS}`);
  } catch {
    return ""; // nothing has been saved yet
  }
  const file = await request("GET", `/contents/status?ref=${latest.object.sha}`);
  return Buffer.from(file.content, "base64").toString("utf8");
}

module.exports = { repository, request, load, save, saveStatus, loadStatus, GitHubError };
