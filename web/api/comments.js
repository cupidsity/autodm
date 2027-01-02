// the Comments tab: your recent posts, their comments, and adding, hiding and deleting them.
// it uses INSTAGRAM_TOKEN, your system user's token, set in Vercel. the token stays on this server:
// it isn't sent to the browser, saved or logged.
const { send, loggedIn, fromThisSite } = require("../lib/session");

const META = process.env.META_API || "https://graph.facebook.com/v26.0";
const POST_FIELDS = "id,caption,permalink,timestamp,comments_count,media_product_type";
const COMMENT_FIELDS = "id,text,username,timestamp,hidden,like_count,replies{id,text,username,timestamp,hidden}";

// shown to the person as is, so it says what to do
class CommentError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

async function meta(method, path, params = {}) {
  const token = (process.env.INSTAGRAM_TOKEN || "").replace(/\s+/g, "");
  if (!token)
    throw new CommentError("Add INSTAGRAM_TOKEN in Vercel first: the same system user token autodm's server uses. Then redeploy.");
  const address = new URL(`${META}/${path}`);
  for (const [name, value] of Object.entries(params)) address.searchParams.set(name, value);
  let response, reply;
  try {
    response = await fetch(address, { method, headers: { Authorization: `Bearer ${token}` } });
    reply = await response.json();
  } catch {
    throw new CommentError("Couldn't reach Instagram. Try again in a minute.", 502);
  }
  if (reply.error?.code === 190)
    throw new CommentError("Instagram says INSTAGRAM_TOKEN is invalid or expired. Make a new one, put it in Vercel and redeploy.");
  if (!response.ok) {
    // instagram's own words say what went wrong, like "you can't reply to a hidden comment"
    const said = reply.error?.error_user_msg || reply.error?.message || "";
    throw new CommentError(said ? `Instagram said: ${said}` : "Instagram didn't do that. Try again in a minute.", 502);
  }
  return reply;
}

// the one Instagram account your system user has, the same one autodm sends from
async function account() {
  const accounts = (await meta("GET", "me/assigned_instagram_accounts", { fields: "id,username" })).data || [];
  if (!accounts.length) throw new CommentError("This token doesn't have an Instagram account. Assign yours to the system user, then make a new token.");
  return accounts[0];
}

// a comment can only be changed here if it's on one of your recent posts
async function checkComment(commentId, posts) {
  const found = await meta("GET", commentId, { fields: "id,media{id}" });
  if (!posts.some((post) => post.id === found.media?.id)) throw new CommentError("That comment isn't on one of your posts.", 403);
}

async function recentPosts(accountId) {
  return (await meta("GET", `${accountId}/media`, { fields: POST_FIELDS, limit: "25" })).data || [];
}

const cleanText = (text) => {
  const cleaned = String(text || "").trim();
  if (!cleaned) throw new CommentError("Write the comment first.");
  if (cleaned.length > 2200) throw new CommentError("Instagram comments can be 2,200 characters at most.");
  return cleaned;
};

module.exports = async (req, res) => {
  if (!["GET", "POST"].includes(req.method)) return send(res, 405, { error: "Not allowed." });
  if (!loggedIn(req)) return send(res, 401, { error: "Log in first." });
  try {
    const me = await account();
    const posts = await recentPosts(me.id);
    const postId = String(req.query?.post || req.body?.post || "");
    if (postId && !posts.some((post) => post.id === postId)) throw new CommentError("That isn't one of your recent posts.", 403);

    if (req.method === "GET") {
      if (!postId) return send(res, 200, { account: { username: me.username }, posts });
      const comments = (await meta("GET", `${postId}/comments`, { fields: COMMENT_FIELDS, limit: "50" })).data || [];
      return send(res, 200, { comments });
    }

    if (!fromThisSite(req)) return send(res, 403, { error: "Open the dashboard and try again." });
    const action = String(req.body?.action || "");
    const commentId = String(req.body?.comment || "");
    if (action === "add") {
      if (!postId) throw new CommentError("Pick a post first.");
      const made = await meta("POST", `${postId}/comments`, { message: cleanText(req.body.text) });
      return send(res, 200, { id: made.id, message: "Comment added." });
    }
    if (!/^\d+$/.test(commentId)) throw new CommentError("Pick a comment first.");
    await checkComment(commentId, posts);
    if (action === "reply") {
      const made = await meta("POST", `${commentId}/replies`, { message: cleanText(req.body.text) });
      return send(res, 200, { id: made.id, message: "Reply added." });
    }
    if (action === "hide" || action === "unhide") {
      await meta("POST", commentId, { hide: String(action === "hide") });
      return send(res, 200, { message: action === "hide" ? "Comment hidden." : "Comment showing again." });
    }
    if (action === "delete") {
      await meta("DELETE", commentId);
      return send(res, 200, { message: "Comment deleted." });
    }
    throw new CommentError("That isn't something the Comments tab can do.");
  } catch (error) {
    if (error instanceof CommentError) return send(res, error.status, { error: error.message });
    console.error("Unexpected error:", error.name);
    return send(res, 500, { error: "Something went wrong. Try again in a minute." });
  }
};
