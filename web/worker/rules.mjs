// The same checks autodm.py makes, so a bad setting never reaches the server.
// Ported from ../lib/rules.js to the Workers runtime: TextEncoder instead of Buffer.byteLength.
// Keep the two in step until the shared-code decision (cupid-platform#30) merges them.
const POST_LINK = /^https:\/\/(?:www\.)?instagram\.com\/(?:[\w.]+\/)?(p|reel|reels|tv)\/([\w-]+)/;
const byteLength = (text) => new TextEncoder().encode(text).length;

export class RuleError extends Error {}

function cleanList(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((item) => String(item).trim()).filter(Boolean))];
}

export function cleanRules(input) {
  if (!Array.isArray(input) || input.length > 200) throw new RuleError("That list of posts isn't valid.");
  const taken = new Set();
  return input.map((raw, index) => {
    const name = String(raw?.name || "").trim().slice(0, 80);
    const label = name || `Post ${index + 1}`;
    const keywords = cleanList(raw?.keywords);
    const message = String(raw?.message || "").trim();
    const link = String(raw?.post || "").trim();

    if (!keywords.length) throw new RuleError(`${label} needs at least one keyword.`);
    if (!message) throw new RuleError(`${label} needs a DM message.`);
    if (byteLength(message) > 1000)
      throw new RuleError(`${label}'s DM is too long. Instagram allows about 1,000 characters.`);

    const rule = { keywords, message };
    let code = "every post";
    if (link) {
      const match = link.match(POST_LINK);
      if (!match) {
        throw new RuleError(link.includes("/share/")
          ? `${label} has a share link. Open the post in a browser and copy the address with /p/ or /reel/ in it.`
          : `${label} needs a full Instagram link with /p/ or /reel/ in it.`);
      }
      code = match[2];
      rule.post = `https://www.instagram.com/${match[1] === "reels" ? "reel" : match[1]}/${code}/`;
    }
    for (const word of keywords) {
      const key = `${code} ${word.toLowerCase()}`;
      if (taken.has(key)) throw new RuleError(`Two entries use "${word}" on the same post. Keep one.`);
      taken.add(key);
    }
    if (name) rule.name = name;
    if (raw?.paused) rule.paused = true;
    return rule;
  });
}

export function cleanReplies(input) {
  if (!Array.isArray(input)) throw new RuleError("That list of replies isn't valid.");
  const replies = cleanList(input);
  if (replies.length > 50) throw new RuleError("Keep it to 50 replies or fewer.");
  const long = replies.find((reply) => reply.length > 300);
  if (long) throw new RuleError(`"${long.slice(0, 30)}..." is too long. Keep each reply under 300 characters.`);
  return replies;
}
