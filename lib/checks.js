const crypto = require("node:crypto");
const { request, repository, load, loadStatus } = require("./github");
const { unlock } = require("./session");

const META = process.env.META_API || "https://graph.facebook.com/v26.0";
const PERMISSIONS = ["instagram_basic", "instagram_manage_comments", "instagram_manage_messages",
  "pages_messaging", "pages_show_list", "pages_read_engagement", "business_management"];

// shown to the person as is, so it has to say what to fix
class CheckError extends Error {}

async function github() {
  if (!process.env.GITHUB_TOKEN)
    throw new CheckError("Vercel doesn't have GITHUB_TOKEN yet. If you just added it, redeploy, wait until it's ready, then log in again.");
  const repo = await request("GET", "");
  if (repo.private)
    throw new CheckError(`${repository()} is private, so your server can't read it. In its GitHub settings, scroll to the bottom and make it public.`);
  // any token can read a public repo. storing a blob that nothing points to is the one way to
  // test saving without changing the repo.
  await request("POST", "/git/blobs", { content: "autodm setup check", encoding: "utf-8" });
  return "Your dashboard can save posts.";
}

async function privacy({ host }) {
  let response;
  try {
    response = await fetch(`https://${host}/privacy`, { redirect: "manual" });
  } catch {
    throw new CheckError("Your privacy page didn't load. Try again in a minute.");
  }
  if (response.status !== 200)
    throw new CheckError("Your privacy page isn't public, so Meta can't open it. In Vercel, turn off Deployment Protection for this project, or use its main address.");
  return "Meta can open your privacy page.";
}

async function readMeta(path, token) {
  let response, reply;
  try {
    response = await fetch(`${META}/${path}`, { headers: { Authorization: `Bearer ${token}` } });
    reply = await response.json();
  } catch {
    throw new CheckError("Couldn't reach Meta. Try again in a minute.");
  }
  if (reply.error?.code === 190)
    throw new CheckError("Meta says this token is invalid or expired. Copy the whole token again, or make a new one.");
  if (!response.ok) throw new CheckError("Meta couldn't check this token right now. Try again in a minute.");
  return reply;
}

async function askMeta(path, token) {
  return (await readMeta(path, token)).data || [];
}

// a Page whose access comes from the linked Instagram account is only in the second list.
// the Page's own token is never asked for, so it doesn't reach the dashboard.
async function hasLinkedPage(username, token) {
  const pages = [...await askMeta("me/accounts?fields=id&limit=100", token),
    ...await askMeta("me/assigned_pages?fields=id&limit=100", token)];
  for (const id of new Set(pages.map((page) => page.id))) {
    const page = await readMeta(`${id}?fields=instagram_business_account{username}`, token);
    if (page.instagram_business_account?.username?.toLowerCase() === username.toLowerCase()) return true;
  }
  return false;
}

// the token is only used for these questions. it isn't saved, logged or sent anywhere else.
async function instagram({ token }) {
  const cleaned = String(token || "").replace(/\s+/g, "");
  if (!/^EAA[\w-]{57,1000}$/.test(cleaned))
    throw new CheckError("That doesn't look like the token. It's long and starts with EAA. The app ID and app secret won't work.");
  const granted = (await askMeta("me/permissions", cleaned))
    .filter((item) => item.status === "granted").map((item) => item.permission);
  const missing = PERMISSIONS.filter((name) => !granted.includes(name));
  if (missing.length)
    throw new CheckError(`This token is missing ${missing.join(", ")}. Make a new one and tick all seven permissions.`);
  const accounts = await askMeta("me/assigned_instagram_accounts?fields=username", cleaned);
  if (accounts.length !== 1)
    throw new CheckError(accounts.length
      ? `Your system user has ${accounts.length} Instagram accounts. Leave only the one autodm should use.`
      : "Your system user doesn't have an Instagram account yet. Assign yours to it, then make a new token.");
  if (!await hasLinkedPage(accounts[0].username, cleaned))
    throw new CheckError(`This token can't see a Facebook Page linked to @${accounts[0].username}. Link the Page to Instagram, assign it to your system user, then make a new token.`);
  return `It works, and it's connected to @${accounts[0].username} and its Facebook Page.`;
}

// cloud-setup.sh works out the same code, and only shows it once autodm is running
function finishCode() {
  return crypto.createHash("sha256").update(`autodm ${repository().toLowerCase()}`).digest("hex").slice(0, 6).toUpperCase();
}

async function server({ code }) {
  if (String(code || "").trim().toUpperCase() !== finishCode())
    throw new CheckError("That isn't the code for this repo. It's the 6 characters at the end of the Cloud Shell output. If you don't see one, the setup didn't finish, so run the command again.");
  return "Your server is running.";
}

// the last step: a real DM has to have gone out
async function post() {
  const { config } = await load();
  if (!(config.rules || []).some((rule) => !rule.paused))
    throw new CheckError("There's no post turned on yet. Add one first.");
  const status = unlock(await loadStatus());
  if (!status) throw new CheckError("Your server hasn't checked in yet. Wait 2 minutes, then try again.");
  const sent = (status.hours || [status.day]).reduce((sum, count) => sum + count, 0);
  if (sent) return "It works. Your first DM went out.";
  if (status.state === "blocked") throw new CheckError("Meta has paused your DMs for now. autodm tries again by itself.");
  throw new CheckError(status.waiting
    ? "autodm saw the comment, and the DM is on its way. Try again in a minute."
    : "No DM has gone out yet. Comment your keyword from a different account, wait 2 minutes, then try again.");
}

module.exports = { CheckError, checks: { github, privacy, instagram, server, post } };
