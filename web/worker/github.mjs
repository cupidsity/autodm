// Settings live in config.json in your GitHub repo. The Worker pulls them from there.
// Ported from ../lib/github.js to the Workers runtime: atob/btoa instead of Buffer, env instead
// of process.env. The request logic was already fetch-based. Keep the two in step.
export class GitHubError extends Error {}

const fromBase64 = (base64) =>
  new TextDecoder().decode(Uint8Array.from(atob(base64.replace(/\s+/g, "")), (character) => character.charCodeAt(0)));

function toBase64(text) {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function request(method, env, body) {
  const api = env.GITHUB_API || "https://api.github.com";
  const branch = env.GITHUB_BRANCH || "main";
  const url = `${api}/repos/${env.GITHUB_REPO}/contents/config.json`;
  let response;
  try {
    response = await fetch(method === "GET" ? `${url}?ref=${encodeURIComponent(branch)}` : url, {
      method,
      headers: {
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "autodm-dashboard",
      },
      body: body && JSON.stringify({ ...body, branch }),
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
      ? "GitHub can't open config.json. Check GITHUB_REPO, and that the token can use that repo."
      : "GitHub won't let the dashboard save. Edit your token on GitHub: select this repo, and set Contents to Read and write.");
  throw new GitHubError(`GitHub had a problem (${response.status}). Try again in a minute.`);
}

export async function load(env) {
  const file = await request("GET", env);
  try {
    return { config: JSON.parse(fromBase64(file.content)), sha: file.sha };
  } catch {
    throw new GitHubError("config.json has a typo. Fix it on GitHub, then reload.");
  }
}

export async function save(config, sha, env) {
  const saved = await request("PUT", env, {
    message: "Update autodm from the dashboard",
    content: toBase64(`${JSON.stringify(config, null, 2)}\n`),
    sha,
  });
  return saved.content.sha;
}
