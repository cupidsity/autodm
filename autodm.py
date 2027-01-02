#!/usr/bin/env python3
"""Send a DM to people who comment a keyword on your Instagram posts.

Uses Meta's official Instagram API. Needs Python 3.9+ and nothing else.

  python3 autodm.py setup     save your access token and check the connection
  python3 autodm.py check     show which permissions your token has
  python3 autodm.py preview   show who would get a DM, without sending anything
  python3 autodm.py test      send ONE real DM (and public reply) and report what happened
  python3 autodm.py send "some text"
                              DM the one comment from the last 7 days with that text
  python3 autodm.py catch-up  DM people who commented in the 7 days before setup
  python3 autodm.py hidden    count comments Instagram is hiding, without sending anything
  python3 autodm.py missed list.csv
                              DM people whose comments autodm can't read, from a list with
                              the columns post, username, time and comment_id
  python3 autodm.py limit     show what Instagram's real hourly DM limit looks like so far
  python3 autodm.py alerts    get a Discord message when something stops working
  python3 autodm.py dashboard ADDRESS KEY
                              show how autodm is doing on your dashboard, which has this command
  python3 autodm.py retest "name, name"
                              let your own test accounts get a DM again
  python3 autodm.py run       keep running and send DMs (Ctrl+C to stop)
"""
import csv
import getpass
import hashlib
import json
import os
import random
import re
import sqlite3
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zoneinfo
from collections import deque
from datetime import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
VERSION = "v26.0"
DAY = 86400
REPLY_WINDOW = 7 * DAY - 600  # Meta allows 7 days; stop 10 minutes early
META_MAX = 750  # DMs to commenters per hour that Meta's docs allow (December 2026)
SAFE_MAX = 675  # 90% of that, so a small miscount can't go over
BATCH = 50  # DMs per pass, so new settings are picked up during a busy spell
PASS_TIME = 300  # seconds per pass, for the same reason when DMs go out slowly
FULL_LOOK = 12 * 3600  # how often to reread a whole week even when Meta's limit runs low
# How many tries these get, because Meta says they can't work. Anything else gets MAX_TRIES.
TRIES = {
    2534025: 1,  # the comment was deleted, is over 7 days old, or was on a Live that ended
    2534022: 2,  # the person can't get this DM
    2534014: 2,  # the person can't be found
    1545133: 2,  # refused for this one person, even though Meta calls it "temporarily unavailable"
}
NOT_FOR_THEM = 1545133  # trying this again soon doesn't help, so the second try is a day later
MAX_TRIES = 20  # about 4 days, because the wait between tries grows to 6 hours
# why Meta says a token stopped working
TOKEN_REASONS = {
    458: "The app was removed from the account.",
    459: "Meta wants the account owner to log in and confirm it's them.",
    460: "The password was changed, or Meta logged the account out to be safe.",
    463: "The token expired.",
    464: "Meta wants the account owner to log in and confirm it's them.",
    467: "The token was turned off.",
}
# These let autodm send through the Facebook Page linked to the Instagram account
PAGE_PERMISSIONS = ["pages_show_list", "pages_read_engagement", "pages_messaging",
                    "business_management"]
TOKEN_FILE = os.path.join(HERE, "token.txt")
ALERTS_FILE = os.path.join(HERE, "discord.txt")
DASHBOARD_FILE = os.path.join(HERE, "dashboard.txt")
CONFIG_FILE = os.path.join(HERE, "config.json")
DB_FILE = os.path.join(HERE, "history.db")

WAIT_HELP = """
Things to try, in order:
  1. Run: python3 autodm.py check     (all three permissions should say yes)
  2. Make sure your Meta app says Published.
  3. Make a new token after publishing, and run setup again.
  4. Wait 30 to 60 minutes and try once more. Meta can take a while to catch up.
If it still fails hours later, your app may need Advanced Access (App Review).
The comment was not marked as done, so it can be retried."""

ACCESS_HELP = """
Instagram refused the DM (error 2534001), and no DM has worked yet.
Check that the commenter didn't delete the chat.""" + WAIT_HELP


# How much of Meta's hourly limit is used, from 0 to 100, and how long until it
# frees up in minutes. Meta reports both along with its replies.
usage = {"percent": 0, "wait": 0}
used = {}  # the same, per kind of request, because DMs have a limit of their own
highest_used = {}  # whichever of Meta's meters is highest: calls, computing time or total time
usage_kinds = {}  # which of Meta's limits each request counted toward
SLOW_DOWN = 70  # check less often and skip public replies, to save calls for DMs
NEARLY_OUT = 90  # stop and wait
SPAM_BLOCK = 368  # Meta's error when it blocks an account for a while for doing too much
BLOCK_HOURS = 12  # how long to leave it alone after that, unless config.json says otherwise

state = {"more": False, "posts": 0, "told": 0, "limit_told": 0}
page_cache = {"token": None, "time": 0, "page": None}
post_cache = {"key": None, "time": 0, "result": None}


class Stop(Exception):
    """A problem the user has to fix before the script can continue."""


class BadToken(Stop):
    """The token stopped working, so nothing can be read or sent with it."""


class NoPermission(Stop):
    """Instagram refused for lack of permission. Sometimes it's only one person."""


class ApiError(Exception):
    def __init__(self, message, code=None, subcode=None, status=None, trace=None):
        super().__init__(message)
        self.code, self.subcode, self.status, self.trace = code, subcode, status, trace

    def details(self):
        """Everything Meta's support needs to look this up."""
        return f"{str(self).splitlines()[0]} ({self.code}/{self.subcode}, trace ID {self.trace})"

    @property
    def about_person(self):
        """True when only this person or comment is the problem, not the account."""
        return str(self.subcode or "").startswith("2534") or self.subcode == NOT_FOR_THEM

    @property
    def temporary(self):
        """Meta had a problem of its own. The DM may have gone out anyway."""
        return not self.about_person and (self.code in (1, 2) or (self.status or 0) >= 500)

    @property
    def app_wide(self):
        """Limits that count every kind of request, so everything has to wait."""
        return self.status == 429 or self.code in (4, 17, 32, 341, 613)

    @property
    def blocked(self):
        """True when Meta has stopped the whole account for a while, not just this one DM."""
        return (self.code == SPAM_BLOCK or self.no_links
                or (self.code == 10 and self.subcode == 1893063))  # the Page can't send for now

    @property
    def no_links(self):
        """Meta's words are "Invalid message id", but this means the account can't send links."""
        return self.code == 508 or self.subcode == 2534122

    @property
    def rate_limited(self):
        """Meta often sends these as a plain 400, so go by its error numbers. The wording is only
        a backup for new numbers, because it can be in another language."""
        if self.about_person:
            return False
        return (self.status == 429 or self.code in (4, 9, 17, 32, 341, 368, 613)
                or 80000 <= (self.code or 0) < 80100
                or re.search(r"rate limit|too many|limit reached|temporarily blocked",
                             str(self), re.IGNORECASE) is not None)


def is_system(token):
    """Business settings (system user) tokens start with EAA and don't use
    the same address as Instagram Login tokens, which start with IG."""
    return token.startswith("EAA")


def log(text):
    print(f"[{datetime.now():%b %d %H:%M:%S}] {text}", flush=True)


# ---------- Instagram API ----------

def read_usage(headers, what=""):
    percents, waits = [], [0]
    for name in ("X-App-Usage", "X-Business-Use-Case-Usage"):
        try:
            data = json.loads(headers.get(name) or "{}")
            groups = [data] if name == "X-App-Usage" else [g for v in data.values() for g in v]
            for group in groups:
                percents += [float(group[k]) for k in
                             ("call_count", "total_time", "total_cputime") if k in group]
                waits.append(float(group.get("estimated_time_to_regain_access") or 0))
        except (ValueError, TypeError, AttributeError, KeyError):
            continue
    kinds = []
    try:
        if headers.get("X-App-Usage"):
            kinds.append(f"general app limit {json.loads(headers['X-App-Usage']).get('call_count')}%")
        for groups in json.loads(headers.get("X-Business-Use-Case-Usage") or "{}").values():
            kinds += [f"{g.get('type')} limit {g.get('call_count')}%" for g in groups]
    except (ValueError, TypeError, AttributeError):
        pass
    if what:
        usage_kinds[what] = ", ".join(kinds) or "not reported"
    highest_used[what] = max(percents, default=None)
    if percents:
        usage["percent"], usage["wait"] = max(percents), max(waits)
        if what:
            used[what] = (max(percents), time.time())


def percent_used(*kinds):
    """Meta's latest figure for these requests. After 15 minutes it's out of date,
    and another request is the only way to get a new one."""
    recent = [percent for percent, when in (used.get(kind, (0, 0)) for kind in kinds)
              if time.time() - when < 900]
    return max(recent, default=0)


def call(method, path, token, params=None, body=None, versioned=True):
    api = os.environ.get("AUTODM_API") or (
        "https://graph.facebook.com" if is_system(token) else "https://graph.instagram.com")
    url = f"{api}/{VERSION}/{path}" if versioned else f"{api}/{path}"
    params = dict(params or {})
    if method == "GET":  # the way Meta documents passing the token when reading
        params["access_token"] = token
    if params:
        url += "?" + urllib.parse.urlencode(params)
    headers = {"Content-Type": "application/json"}
    if method != "GET":
        headers["Authorization"] = f"Bearer {token}"
    data = json.dumps(body).encode() if body is not None else None
    what = {"messages": "sending DMs", "comments": "checking comments",
            "replies": "checking comments" if method == "GET" else "public replies",
            "media": "finding posts"}.get(path.split("/")[-1], "")
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as res:
            read_usage(res.headers, what)
            return json.loads(res.read())
    except urllib.error.HTTPError as e:
        read_usage(e.headers, what)
        try:
            err = json.loads(e.read()).get("error", {})
        except (ValueError, AttributeError):
            err = {}
        error = ApiError(err.get("message", f"HTTP {e.code}"), err.get("code"),
                         err.get("error_subcode"), e.code, err.get("fbtrace_id"))
    except (OSError, ValueError) as e:
        raise ApiError(f"Connection problem: {getattr(e, 'reason', e)}") from None
    if error.code == 190:
        detail = str(error).replace(token, "[token]")
        reason = TOKEN_REASONS.get(error.subcode)
        raise BadToken("Instagram says your access token is invalid or expired. "
                   + (f"{reason} " if reason else "") + "Generate a "
                   "new one, then run: python3 autodm.py setup\n"
                   f"Instagram's exact words: {detail}")
    if error.subcode == 2534041 or "disabled access" in str(error).lower():
        raise Stop("Instagram is blocking message access. In the Instagram app, go to "
                   "Settings > Messages and story replies, find 'Connected tools', and turn "
                   "on 'Allow access to messages'. Wait a minute, then try again.")
    if not error.rate_limited and not error.blocked and not error.about_person and (
            error.code == 10 or (error.code and 200 <= error.code <= 299)):
        raise NoPermission(f"Your app is missing a permission. Instagram said: {error}\n{WAIT_HELP}")
    raise error


def get_system_account(token):
    """Find the Instagram account assigned to a system user."""
    try:
        reply = call("GET", "me/permissions", token)
        granted = {p["permission"] for p in reply["data"] if p.get("status") == "granted"}
    except (ApiError, Stop, KeyError):
        granted = None  # can't tell, so carry on
    if granted is not None:
        missing = {"instagram_basic", "instagram_manage_comments",
                   "instagram_manage_messages"} - granted
        if missing:
            raise Stop("This token is missing: " + ", ".join(sorted(missing)) + "\n"
                       "Generate it again and tick those permissions.")
    try:
        found = call("GET", "me/assigned_instagram_accounts", token,
                     {"fields": "id,username"}).get("data", [])
    except ApiError:
        found = []
    if len(found) == 1 and found[0].get("username"):
        return str(found[0]["id"]), found[0]["username"]
    print("Couldn't pick your Instagram account automatically. Copy its ID from "
          "Business settings > Instagram profiles.")
    user_id = input("Instagram ID: ").strip()
    if not user_id.isdigit():
        raise Stop("The ID should be all numbers.")
    return user_id, call("GET", user_id, token, {"fields": "username"})["username"]


def get_account(token):
    if is_system(token):
        return get_system_account(token)
    me = call("GET", "me", token, {"fields": "user_id,username"})
    if isinstance(me.get("data"), list) and me["data"]:
        me = me["data"][0]
    return str(me["user_id"]), me["username"]


def shortcode(link):
    match = re.search(r"/(?:p|reel|reels|tv)/([\w-]+)", link or "")
    return match.group(1) if match else None


def get_posts(token, user_id, recent, wanted):
    """The most recent posts, plus any older posts named in the rules."""
    posts, missing, after, seen = [], set(wanted), None, 0
    while seen < 1000:
        params = {"fields": "id,permalink", "limit": 50}
        if after:
            params["after"] = after
        page = call("GET", f"{user_id}/media", token, params)
        for post in page.get("data", []):
            code = shortcode(post.get("permalink"))
            if seen < recent or code in missing:
                posts.append({"id": post["id"], "code": code})
                missing.discard(code)
            seen += 1
        after = page.get("paging", {}).get("cursors", {}).get("after")
        if not after or not page.get("data") or (seen >= recent and not missing):
            break
    return posts, missing


def comment_time(comment):
    return datetime.strptime(comment["timestamp"], "%Y-%m-%dT%H:%M:%S%z").timestamp()


def new_comments(token, db, post_id, cutoff, everything=False):
    """Comments that aren't in the history yet, newest first. Stops at the first page
    with nothing new, unless asked to look through everything since the cutoff."""
    found, after = [], None
    for _ in range(400):
        params = {"fields": "id,text,timestamp,username,from", "limit": 50}
        if after:
            params["after"] = after
        page = call("GET", f"{post_id}/comments", token, params)
        recent = [c for c in page.get("data", []) if comment_time(c) >= cutoff]
        fresh = [c for c in recent if not is_done(db, c["id"])]
        found += fresh
        following = page.get("paging", {}).get("cursors", {}).get("after")
        # Instagram drops comments after picking a page, so an empty one isn't the end
        if not following or following == after or (
                page.get("data") and not (recent if everything else fresh)):
            break
        after = following
    return found


def my_comments(token, db, post_id):
    """The comments you left on your own post, like a pinned one. Meta doesn't say which is pinned,
    and it can be older than everything else, so every page gets read twice a day to find them."""
    user_id, username = get_info(db, "user_id"), (get_info(db, "username") or "").lower()
    saved = json.loads(get_info(db, f"mine_{post_id}") or '{"time": 0, "ids": [], "gone": []}')
    if time.time() - saved["time"] > FULL_LOOK and percent_used("checking comments") < SLOW_DOWN:
        ids, after = [], None
        for _ in range(100):
            page = call("GET", f"{post_id}/comments", token,
                        {"fields": "id,username,from", "limit": 50, **({"after": after} if after else {})})
            ids += [c["id"] for c in page.get("data", [])
                    if person_of(c) == user_id or (username and username_of(c) == username)]
            following = page.get("paging", {}).get("cursors", {}).get("after")
            if not following or following == after:
                break
            after = following
        saved.update(time=time.time(), ids=ids)
        set_info(db, f"mine_{post_id}", json.dumps(saved))
    # plus any new ones since then
    newer = [row[0] for row in db.execute(
        "SELECT id FROM comments WHERE post=? AND parent='' AND username!='' AND username=?", (post_id, username))]
    return [c for c in dict.fromkeys(saved["ids"] + newer) if c not in saved["gone"]], saved


def new_replies(token, db, post_id, cutoff):
    """Replies under your own comments that aren't in the history yet."""
    mine, saved = my_comments(token, db, post_id)
    found = []
    for parent in mine:
        after = None
        try:
            for _ in range(100):
                page = call("GET", f"{parent}/replies", token, {
                    "fields": "id,text,timestamp,username,from", "limit": 50, **({"after": after} if after else {})})
                found += [{**c, "parent": parent} for c in page.get("data", [])
                          if comment_time(c) >= cutoff and not is_done(db, c["id"])]
                following = page.get("paging", {}).get("cursors", {}).get("after")
                if not following or following == after:
                    break
                after = following
        except ApiError as e:
            if e.code != 100:
                raise
            saved["gone"].append(parent)  # you deleted it
            set_info(db, f"mine_{post_id}", json.dumps(saved))
    return found


# ---------- history ----------

def open_db():
    db = sqlite3.connect(DB_FILE)
    db.execute("""CREATE TABLE IF NOT EXISTS comments (
        id TEXT PRIMARY KEY, post TEXT, person TEXT, status TEXT,
        attempts INTEGER DEFAULT 0, time REAL)""")
    have = {row[1] for row in db.execute("PRAGMA table_info(comments)")}
    for column in ("username", "message"):  # added later, so older files need them
        if column not in have:
            db.execute(f"ALTER TABLE comments ADD COLUMN {column} TEXT DEFAULT ''")
    if "parent" not in have:  # for a reply, the comment it's under
        db.execute("ALTER TABLE comments ADD COLUMN parent TEXT DEFAULT ''")
    if "greeting" not in have:  # so a second try sends the same words as the first
        db.execute("ALTER TABLE comments ADD COLUMN greeting TEXT")
    if "keyword" not in have:
        # The waiting list. The comment's own text is never saved, only the keyword.
        for column in ("keyword TEXT DEFAULT ''", "code TEXT DEFAULT ''",
                       "created REAL DEFAULT 0", "due REAL DEFAULT 0"):
            db.execute(f"ALTER TABLE comments ADD COLUMN {column}")
        db.execute("DELETE FROM comments WHERE status='retry'")  # will be found again
    # What Meta said about the DM limit, next to how many DMs went out in that hour
    db.execute("""CREATE TABLE IF NOT EXISTS dm_usage (
        time REAL, sent INTEGER, percent REAL, refused INTEGER)""")
    db.execute("CREATE TABLE IF NOT EXISTS info (key TEXT PRIMARY KEY, value TEXT)")
    # public replies waiting for their turn, a few minutes after the DM
    db.execute("CREATE TABLE IF NOT EXISTS replies (id TEXT PRIMARY KEY, username TEXT, due REAL)")
    db.commit()
    return db


def get_info(db, key):
    row = db.execute("SELECT value FROM info WHERE key=?", (key,)).fetchone()
    return row[0] if row else None


def set_info(db, key, value):
    with db:
        db.execute("INSERT OR REPLACE INTO info VALUES (?,?)", (key, str(value)))


def is_done(db, comment_id):
    return db.execute("SELECT 1 FROM comments WHERE id=?", (comment_id,)).fetchone() is not None


def waiting(db):
    return db.execute("SELECT COUNT(*) FROM comments WHERE status IN ('pending','retry')"
                      ).fetchone()[0]


def record(db, comment, post_id, status, message=""):
    with db:
        db.execute("""INSERT INTO comments
            (id, post, person, status, attempts, time, username, message)
            VALUES (?,?,?,?,1,?,?,?)
            ON CONFLICT(id) DO UPDATE SET status=excluded.status,
            attempts=attempts+1, time=excluded.time, message=excluded.message""",
                   (comment["id"], post_id, person_of(comment), status, time.time(),
                    username_of(comment), fingerprint(message)))


def set_status(db, comment_id, status, due=0):
    with db:
        db.execute("UPDATE comments SET status=?, due=? WHERE id=?", (status, due, comment_id))


def attempts(db, comment_id):
    row = db.execute("SELECT attempts FROM comments WHERE id=?", (comment_id,)).fetchone()
    return row[0] if row else 0


def already_messaged(db, post_id, comment, message):
    """One DM per person per post, and never the same message twice anywhere."""
    person, username = person_of(comment), username_of(comment)
    return bool(person) and db.execute(
        """SELECT 1 FROM comments WHERE status='sent' AND (post=? OR message=?)
        AND (person=? OR (?!='' AND (username=? OR lower(person)=?)))""",
        (post_id, fingerprint(message), person, username, username, username)
    ).fetchone() is not None


def plan_keys(comment, post_id, rule):
    """The same test for preview, which can't look back at DMs it never sent."""
    who = {person_of(comment).lower(), username_of(comment)} - {""}
    return {(name, about) for name in who for about in (post_id, rule["message"])}


def sent_since(db, when):
    return db.execute("SELECT COUNT(*) FROM comments WHERE status='sent' AND time>?",
                      (when,)).fetchone()[0]


def sent_lately(db):
    """DMs in the last hour that count toward the limit in use now, so not the ones sent
    the direct way before switching to the Page."""
    since = time.time() - 3600
    if limit_name(db) == "page":
        since = max(since, float(get_info(db, "page_since") or time.time()))
    return sent_since(db, since)


def note_dm_usage(db, refused=False):
    """Save Meta's figure after each DM, to work out the real limit."""
    percent = highest_used.get("sending DMs")
    if percent is None and not refused:
        return
    sent = sent_lately(db)
    with db:
        db.execute("INSERT INTO dm_usage VALUES (?,?,?,?)",
                   (time.time(), sent, percent, int(refused)))
        db.execute("DELETE FROM dm_usage WHERE time<?", (time.time() - 30 * DAY,))
    if refused or (sent >= 20 and time.time() - state["limit_told"] > 3600):
        state["limit_told"] = time.time()
        log(describe_limit(db))


def describe_limit(db):
    """The best guess at the real hourly DM limit, from the last 30 days."""
    parts = []
    refused = db.execute("""SELECT sent FROM dm_usage WHERE refused=1
        ORDER BY time DESC LIMIT 1""").fetchone()
    if refused:
        parts.append(f"Meta last said stop after {refused[0]} DMs in an hour.")
    best = db.execute("""SELECT sent, percent FROM dm_usage WHERE refused=0
        ORDER BY percent DESC, sent DESC LIMIT 1""").fetchone()
    if not best:
        parts.append("No usage figures from Meta yet.")
    else:
        sent, percent = best
        seen = f"{sent} DMs in an hour used {percent:.0f}%"
        if percent >= 5:  # Meta rounds, so the answer is a range
            low, high = 100 * sent / (percent + 1), 100 * sent / max(percent - 1, 1)
            parts.append(f"{seen}, so the limit looks like {low:.0f} to {high:.0f} an hour.")
        elif sent >= 50:
            parts.append(f"{seen}, so the limit Meta reports is well above 750 or doesn't "
                         "count DMs." if percent < 1 else
                         f"{seen}, so the limit looks like more than "
                         f"{100 * sent / (percent + 1):.0f} an hour.")
        else:
            parts.append(f"{seen}. That's too few to tell yet.")
    return "Real DM limit: " + " ".join(parts)


def person_of(comment):
    return (comment.get("from") or {}).get("id") or comment.get("username") or ""


def username_of(comment):
    name = comment.get("username") or (comment.get("from") or {}).get("username")
    return (name or "").lower()


def name_of(comment):
    return f"@{username_of(comment)}" if username_of(comment) else "someone"


def testers_now(db):
    return {name for name, until in json.loads(get_info(db, "testers") or "{}").items() if until > time.time()}


def retest(db, text):
    """Forget that these accounts got a DM, so their next comment gets one again, and put them first
    in line for a day. Their old comments stay used up, because Meta allows one DM per comment."""
    names = {name.strip().lstrip("@").lower() for name in re.split(r"[\s,]+", text)} - {""}
    if not names or not all(re.fullmatch(r"[\w.]{1,30}", name) for name in names):
        raise Stop("Type Instagram usernames, separated by commas.")
    done = {}
    for name in sorted(names):
        people = {row[0] for row in db.execute(
            "SELECT person FROM comments WHERE username=? AND person!=''", (name,))} | {name}
        marks = ",".join("?" * len(people))
        with db:  # a keyword keeps it from being looked at again when the keywords change
            done[name] = db.execute(
                f"""UPDATE comments SET status='skipped', message='', keyword=CASE keyword WHEN '' THEN '-'
                ELSE keyword END WHERE status='sent' AND (username=? OR person IN ({marks}))""",
                (name, *people)).rowcount
    until = {name: time.time() + DAY for name in testers_now(db) | names}
    set_info(db, "testers", json.dumps(until))
    return done


def fingerprint(message):
    return hashlib.sha256(message.strip().encode()).hexdigest() if message else ""


# ---------- alerts ----------

def post_to_discord(address, text):
    site = os.environ.get("AUTODM_DISCORD") or "https://discord.com"
    # no mentions, so an alert can never ping the whole server
    body = {"content": text[:1900], "allowed_mentions": {"parse": []}}
    request = urllib.request.Request(
        address.replace("https://discord.com", site, 1), data=json.dumps(body).encode(), method="POST",
        # Discord turns away Python's usual name
        headers={"Content-Type": "application/json", "User-Agent": "autodm (alerts, 1.0)"})
    with urllib.request.urlopen(request, timeout=15):
        pass


def alert(db, topic, text):
    """Tell the owner on Discord, at most once every 6 hours per topic. Never includes
    commenters' names, and a problem here never stops autodm."""
    try:
        with open(ALERTS_FILE, encoding="utf-8") as f:
            address = f.read().strip()
    except OSError:
        return  # alerts aren't set up
    try:
        if time.time() - float(get_info(db, f"alert_{topic}") or 0) < 6 * 3600:
            return
        post_to_discord(address, text)
        set_info(db, f"alert_{topic}", time.time())
    except Exception as e:  # the address is a secret, so only say what kind of problem it was
        log(f"Couldn't send a Discord alert ({type(e).__name__}).")


def set_up_alerts(db):
    print("Paste your Discord webhook address and press Enter.")
    address = "".join(getpass.getpass("Webhook (it stays hidden as you paste): ").split())
    match = re.fullmatch(r"https://(?:(?:ptb|canary)\.)?discord(?:app)?\.com/api/(?:v\d+/)?"
                         r"(webhooks/\d+/[\w-]+)/?", address)
    if not match:
        raise Stop("That isn't a webhook address. It starts with https://discord.com/api/webhooks/")
    address = "https://discord.com/api/" + match.group(1)
    try:
        post_to_discord(address, "autodm alerts are on. You'll get a message here if it stops working.")
    except OSError as e:
        raise Stop(f"Discord didn't accept it ({getattr(e, 'code', None) or 'no connection'}). "
                   "Copy the webhook address again.")
    with open(os.open(ALERTS_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
        f.write(address)
    os.chmod(ALERTS_FILE, 0o600)
    print("Alerts are on. Check your Discord channel for a test message.")


# ---------- status ----------

def status_now(db):
    """How autodm is doing, in numbers. Discord and the dashboard both show this."""
    now, most = time.time(), SAFE_MAX
    try:
        config = load_config()
        state = "quiet" if is_quiet(config) else "running"
        most = min(most, int(config.get("max_dms_per_hour", most)))
    except Stop:
        state, config = "settings", {}
    blocked, pace = blocked_until(db), slow_start(db, config)
    oldest = db.execute("SELECT MIN(created) FROM comments WHERE status IN ('pending','retry')").fetchone()[0]
    first = int(now // 3600) - 167  # the dashboard's chart covers 7 days
    counts = dict(db.execute("SELECT CAST(time / 3600 AS INTEGER), COUNT(*) FROM comments "
                             "WHERE status='sent' AND time>=? GROUP BY 1", (first * 3600,)))
    return {
        "limit": min(pace, most),
        "from": first,
        "hours": [counts.get(hour, 0) for hour in range(first, first + 168)],
        "state": "blocked" if blocked and state != "settings" else state,
        "again": int(blocked),
        "waiting": waiting(db),
        "hour": sent_since(db, now - 3600),
        "day": sent_since(db, now - DAY),
        "pace": pace if pace < most else 0,  # 0 means it isn't being held back
        "replies": db.execute("SELECT COUNT(*) FROM replies").fetchone()[0],
        "deadline": int(oldest + REPLY_WINDOW) if oldest else 0,
        "failed": db.execute("SELECT COUNT(*) FROM comments WHERE status='failed' AND time>?",
                             (now - 7 * DAY,)).fetchone()[0],
    }


def caught_up_at(db, config):
    """When everyone waiting now should have their DM, going by the limits autodm follows, or 0
    if nobody is waiting. It only reads the history, so Discord can use it too."""
    people = waiting(db)
    if not people:
        return 0
    now = time.time()
    start_at = config.get("start_sending_at")
    when = max(now, blocked_until(db), resting_until(db),
               datetime.fromisoformat(start_at).timestamp() if start_at else 0)
    recent = deque(row[0] for row in db.execute(
        "SELECT time FROM comments WHERE status='sent' AND time>? ORDER BY time", (now - 3600,)))
    route = "page" if get_info(db, "dm_route") == "page" else "learned"
    for _ in range(min(people, 20000)):
        while in_quiet_hours(config, when):
            when += 300
        while recent and recent[0] <= when - 3600:
            recent.popleft()
        most = max(1, most_per_hour(db, config, route, when))
        if len(recent) >= most:
            when = recent[len(recent) - most] + 3600
        recent.append(when)
        # the average random wait, plus the few seconds each DM takes
        when += sum(gap_range(slow_start(db, config, when), config)) / 2 + 5
    return int(when)


def post_status(address, key, status):
    request = urllib.request.Request(
        f"{address}/api/status", data=json.dumps(status).encode(), method="POST",
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {key}", "User-Agent": "autodm"})
    with urllib.request.urlopen(request, timeout=20):
        pass


def connect_dashboard(db, address, key):
    address = address.rstrip("/")
    if not re.fullmatch(r"https://[\w.-]+(/[\w./-]*)?", address) and not os.environ.get("AUTODM_API"):
        raise Stop("The address should start with https://. Copy the whole command from your dashboard.")
    try:
        post_status(address, key, status_now(db))
    except (OSError, ValueError) as e:
        raise Stop(f"Your dashboard didn't accept it ({getattr(e, 'code', None) or 'no connection'}). "
                   "Reload the dashboard and copy the command again.")
    with open(os.open(DASHBOARD_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
        f.write(f"{address} {key}")
    os.chmod(DASHBOARD_FILE, 0o600)
    print("Connected. Your dashboard now shows how autodm is doing.")


def keep_reporting():
    """Runs beside the main loop, so the dashboard stays up to date even while autodm waits."""
    db, last, sent_at, told = open_db(), None, 0, 0
    while True:
        try:
            with open(DASHBOARD_FILE, encoding="utf-8") as f:
                address, key = f.read().split()
            status = status_now(db)
            if status != last or time.time() - sent_at > 300:
                post_status(address, key, status)
                last, sent_at = status, time.time()
        except FileNotFoundError:
            pass  # not connected to a dashboard
        except Exception as e:  # never let this get in the way of sending DMs
            if time.time() - told > 6 * 3600:
                told = time.time()
                log(f"Couldn't update the dashboard ({getattr(e, 'code', None) or type(e).__name__}). If it "
                    "keeps happening, copy the command from your dashboard again.")
        time.sleep(60)


# ---------- settings ----------

def load_config():
    try:
        with open(CONFIG_FILE, encoding="utf-8") as f:
            config = json.load(f)
    except FileNotFoundError:
        raise Stop("config.json is missing. Keep it in the same folder as autodm.py.")
    except ValueError as e:
        raise Stop(f"config.json has a typo: {e}")
    rules = config.get("rules")
    if not isinstance(rules, list) or not all(isinstance(x, dict) for x in rules):
        raise Stop('config.json needs a list called "rules".')
    greetings = config.setdefault("dm_greetings", [])
    if not isinstance(greetings, list) or not all(isinstance(x, str) and x.strip() for x in greetings):
        raise Stop('"dm_greetings" needs to be a list of short texts, like ["Here you go!"]')
    for n, rule in enumerate(rules, 1):
        if not isinstance(rule.get("keywords"), list) or not any(rule["keywords"]):
            raise Stop(f'Rule {n} needs keywords, like "keywords": ["link"]')
        message = rule.get("message", "").strip()
        if not message:
            raise Stop(f"Rule {n} needs a message.")
        longest = max((len(fill_in(f"{greeting}\n\n{message}", "@" + "n" * 30, word).encode())
                       for greeting in greetings or [""] for word in map(str, rule["keywords"])))
        if longest > 1000:
            raise Stop(f"Rule {n}'s message is too long. Instagram allows 1000 bytes.")
        if rule.get("post") and not shortcode(rule["post"]):
            raise Stop(f"Rule {n}'s post should be a full Instagram post link.")
    replies = config.setdefault("public_replies", [])
    if not isinstance(replies, list) or not all(isinstance(x, str) and x.strip() for x in replies):
        raise Stop('"public_replies" needs to be a list of short texts, like ["Sent!"]')
    if int(config.get("check_every_seconds", 180)) < 15:
        raise Stop("check_every_seconds must be 15 or more.")
    quiet = config.get("quiet_hours")
    if quiet and not (isinstance(quiet, list) and len(quiet) == 2
                      and all(isinstance(hour, int) and 0 <= hour <= 23 for hour in quiet)):
        raise Stop('"quiet_hours" needs two hours from 0 to 23, like [1, 6] for 1 to 6 AM.')
    try:
        if config.get("start_sending_at"):
            assert datetime.fromisoformat(config["start_sending_at"]).tzinfo
    except (AssertionError, ValueError, TypeError):
        raise Stop('"start_sending_at" needs a date, time and time zone, like "2027-01-31T10:00:00-05:00".')
    try:
        zoneinfo.ZoneInfo(config.get("time_zone", "UTC"))
    except (zoneinfo.ZoneInfoNotFoundError, ValueError, TypeError):
        raise Stop('"time_zone" needs a name like "America/New_York".')
    if int(config.get("reply_to_one_in", 1)) < 0:
        raise Stop('"reply_to_one_in" must be 1 or more, or 0 for no public replies.')
    gap = config.get("seconds_between_dms", 2)
    if not (isinstance(gap, (int, float)) and gap >= 0 or isinstance(gap, list) and len(gap) == 2
            and all(isinstance(wait, (int, float)) for wait in gap) and 0 <= gap[0] <= gap[1]):
        raise Stop('"seconds_between_dms" needs the shortest and longest wait, like [18, 22].')
    wait = config.get("hours_after_block", BLOCK_HOURS)
    waits = wait if isinstance(wait, list) else [wait]
    if not (1 <= len(waits) <= 2 and all(isinstance(hours, (int, float)) and 1 <= hours <= 168 for hours in waits)):
        raise Stop('"hours_after_block" must be from 1 to 168 hours, or two like [1, 6].')
    button = config.get("link_button", "")
    if not isinstance(button, str) or len(button) > 20:
        raise Stop('"link_button" is the words on the button, 20 letters at most, like "open the link"')
    for n, rule in enumerate(rules, 1):
        if not isinstance(rule.get("link_button", ""), str) or len(rule.get("link_button", "")) > 20:
            raise Stop(f'Rule {n}\'s "link_button" is the words on its button, 20 letters at most.')
    steps = config.get("slow_after_block", SLOW_AFTER_BLOCK)
    if not (isinstance(steps, list) and all(isinstance(step, list) and len(step) == 2
                                            and all(isinstance(n, (int, float)) for n in step)
                                            and 0 < step[0] <= 720 and step[1] >= 1 for step in steps)):
        raise Stop('"slow_after_block" needs [hours, DMs per hour] pairs, like [[24, 10], [48, 50]].')
    config["rules"] = [rule for rule in rules if not rule.get("paused")]
    return config


def watched_posts(token, user_id, config):
    """Only posts that a rule covers, so comments on other posts stay
    unanswered and can still get a DM if you add that post later."""
    rules = config["rules"]
    if not rules:
        return [], set()
    wanted = {shortcode(rule["post"]) for rule in rules if rule.get("post")}
    everywhere = any(not rule.get("post") for rule in rules)
    recent = int(config.get("recent_posts", 10)) if everywhere else 0
    # Looking posts up costs a call, so remember them. A post that wasn't found, or
    # a rule for all recent posts, is worth another look every so often.
    key = (user_id, recent, frozenset(wanted))
    cached = post_cache["result"] if post_cache["key"] == key else None
    if cached and (time.time() - post_cache["time"] < 900 or not (recent or cached[1])):
        return cached
    result = get_posts(token, user_id, recent, wanted)
    post_cache.update(key=key, time=time.time(), result=result)
    return result


def find_match(rules, text, code):
    """Whole-word match, ignoring case and stretched endings like "linkkk". Rules for a
    specific post win.
    Returns the rule and the keyword that matched."""
    for rule in sorted(rules, key=lambda r: not r.get("post")):
        if rule.get("post") and shortcode(rule["post"]) != code:
            continue
        for word in filter(None, rule["keywords"]):
            if re.search(rf"(?<!\w){re.escape(word)}{re.escape(word[-1])}*(?!\w)", text or "", re.IGNORECASE):
                return rule, word
    return None, ""


def find_rule(rules, text, code):
    return find_match(rules, text, code)[0]


def save_token(db, token):
    fd = os.open(TOKEN_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(token)
    set_info(db, "token_saved", time.time())


def load_token(db):
    try:
        with open(TOKEN_FILE) as f:
            token = f.read().strip()
    except FileNotFoundError:
        raise Stop("Run this first: python3 autodm.py setup")
    if not is_system(token) and time.time() - float(get_info(db, "token_saved") or 0) > 7 * DAY:
        try:
            reply = call("GET", "refresh_access_token", token, versioned=False,
                         params={"grant_type": "ig_refresh_token"})
            token = reply["access_token"]
            save_token(db, token)
            log("Renewed your access token.")
        except (ApiError, KeyError) as e:
            log(f"Couldn't renew the access token yet, will try again: {e}")
    return token


# ---------- main work ----------

def recheck_skipped(db, rules):
    """When the posts or keywords change, look again at comments that matched nothing before."""
    current = json.dumps(sorted([shortcode(rule["post"]) if rule.get("post") else "",
                                 sorted(word.lower() for word in rule["keywords"])]
                                for rule in rules))
    if get_info(db, "keywords") == current:
        return
    with db:
        db.execute("DELETE FROM comments WHERE status='skipped' AND keyword=''")
    set_info(db, "full_look", 0)
    set_info(db, "keywords", current)


def look_for_comments(db, token, config, save=True, older=False, skip=frozenset()):
    """Put everyone who commented a keyword on the waiting list. A post's comments are
    saved together, so stopping halfway can't leave any out."""
    user_id, username = get_info(db, "user_id"), get_info(db, "username")
    cutoff = max(0 if older else float(get_info(db, "started")), time.time() - REPLY_WINDOW)
    if save:
        recheck_skipped(db, config["rules"])
    # Instagram's list changes: a comment can be missing at first, show up hours later on an
    # older page, then vanish. So read every page each time, unless Meta's limit is running low.
    overdue = time.time() - float(get_info(db, "full_look") or 0) > FULL_LOOK
    everything = older or overdue or percent_used("checking comments", "finding posts") < SLOW_DOWN
    posts, missing = watched_posts(token, user_id, config)
    state["posts"] = len(posts)
    for code in missing:
        log(f"Couldn't find post {code} on your account. Check its link in config.json.")
    found, complete = [], True
    for post in posts:
        try:
            comments = new_comments(token, db, post["id"], cutoff, everything)
        except (ApiError, NoPermission) as e:
            if getattr(e, "rate_limited", False) or not sent_since(db, 0):
                raise
            post_cache["key"] = None  # it may have been deleted, so look again
            complete = False
            log(f"Couldn't read the comments on {post['code']}, will try again: {e}")
            continue
        try:
            comments = new_replies(token, db, post["id"], cutoff) + comments
        except (ApiError, NoPermission) as e:  # the comments above still count
            if getattr(e, "rate_limited", False):
                raise
            complete = False
            log(f"Couldn't read the replies to your comments on {post['code']}, will try again: {e}")
        rows = []
        for c in reversed(comments):
            rule, word = find_match(config["rules"], c.get("text"), post["code"])
            mine = person_of(c) == user_id or name_of(c) == f"@{username.lower()}"
            rows.append((c["id"], post["id"], person_of(c),
                         "pending" if rule and not mine and username_of(c) not in skip else "skipped", time.time(),
                         username_of(c), word, post["code"], comment_time(c), c.get("parent", "")))
        if save:
            with db:
                db.executemany("""INSERT OR IGNORE INTO comments
                    (id, post, person, status, time, username, keyword, code, created, parent)
                    VALUES (?,?,?,?,?,?,?,?,?,?)""", rows)
        found += [row for row in rows if row[3] == "pending"]
    if save and everything and complete:
        set_info(db, "full_look", time.time())
    return found


def catch_up(db, config):
    """Show who commented before setup, then put them on the waiting list if you say yes."""
    people, token = {}, load_token(db)
    for _, post, person, _, _, username, word, code, created, _ in look_for_comments(
            db, token, config, save=False, older=True):
        comment = {"username": username, "from": {"id": person}}
        if not already_messaged(db, post, comment, find_rule(config["rules"], word, code)["message"]):
            who = person or username
            people[who] = min((created, name_of(comment)), people.get(who, (created, "~")))
    if not people:
        print("Nobody from the last 7 days is waiting for a DM.")
        return 0
    print(f"{len(people)} people commented your keywords in the last 7 days and haven't been DMed:\n")
    for created, name in sorted(people.values()):
        print(f"  {name}, {(time.time() - created) / DAY:.1f} days ago")
    print("\nautodm can't tell if you already sent someone the link yourself.")
    names = input("Usernames to leave out, separated by commas (or press Enter): ")
    skip = {name.strip().lstrip("@").lower() for name in names.split(",")} - {""}
    known = {name.lstrip("@") for _, name in people.values()}
    if skip - known:
        raise Stop(f"Not on the list: {', '.join(sorted(skip - known))}. Nothing was sent, so "
                   "check the spelling and run this again.")
    count = sum(name.lstrip("@") not in skip for _, name in people.values())
    if not count:
        raise Stop("That leaves nobody to DM.")
    replies = input("Reply under their comments too? Type yes or no: ").strip().lower() == "yes"
    if input(f"DM {count} people? Type yes: ").strip().lower() != "yes":
        raise Stop("Nothing was sent.")
    set_info(db, "catch_up_replies", "yes" if replies else "no")
    look_for_comments(db, token, config, older=True, skip=skip)
    print("They're on the waiting list, oldest first. If autodm is running, the first DMs go out "
          "within a few minutes. If it isn't, start it with: python3 autodm.py run")
    return 0


def blocked_until(db):
    """When to try again after a spam block, or 0. It's saved, so a restart can't skip it."""
    until = float(get_info(db, "blocked_until") or 0)
    return until if until > time.time() else 0


def hours_text(hours):
    return f"{hours:g} hour" + ("" if hours == 1 else "s")


def block_hours(config, again=False):
    """How long to wait after a block. "hours_after_block" is one number, or two like [1, 6]: try
    again after 1 hour, and if it's still blocked, wait 6 hours each time after that."""
    hours = config.get("hours_after_block", BLOCK_HOURS)
    if isinstance(hours, list):
        hours = hours[1] if again else hours[0]
    return float(hours)


def move_block(db, config):
    """If "hours_after_block" changed during a block, move the next try to match."""
    hours = block_hours(config, get_info(db, "block_again") == "yes")
    before = float(get_info(db, "blocked_hours") or BLOCK_HOURS)
    if hours == before or not blocked_until(db):
        return
    set_info(db, "blocked_until", blocked_until(db) + (hours - before) * 3600)
    set_info(db, "blocked_hours", hours)
    left = max(0, blocked_until(db) - time.time()) / 3600
    log(f"Moved the next try to {hours:g} hours after the block, so {left:.1f} hours from now.")


def resting_until(db):
    """When to carry on after Instagram asked us to slow down, or 0. Saved for the same reason."""
    until = float(get_info(db, "resting_until") or 0)
    return until if until > time.time() else 0


def note_block(db, links=False):
    """Stop all DMs and replies for a while. Trying again sooner can make a spam block longer."""
    if blocked_until(db):
        return
    again = get_info(db, "tell_when_back") == "yes"  # nothing has gone out since the last block
    tried = float(get_info(db, "blocked_hours") or BLOCK_HOURS)
    hours = block_hours(load_config(), again)
    set_info(db, "blocked_until", time.time() + hours * 3600)
    set_info(db, "blocked_hours", hours)
    set_info(db, "block_again", "yes" if again else "no")
    reason = ("Meta isn't letting this account send links for now" if links else
              "Meta blocked this account for now, because it looked like spam")
    log(f"{reason}. Nothing will be sent for "
        f"{hours_text(hours)}. {waiting(db)} people stay on the waiting list.")
    set_info(db, "alert_block", 0)  # each block is news
    if again:
        alert(db, "block", f"**Still blocked.** The try after {hours_text(tried)} didn't work, so autodm "
              f"waits {hours_text(hours)} this time. {waiting(db)} people are waiting.")
    else:
        alert(db, "block", f"**DMs are paused.** {reason}. "
              f"autodm tries again in {hours_text(hours)}. {waiting(db)} people are waiting.")
    set_info(db, "tell_when_back", "yes")


SLOW_AFTER_BLOCK = [[24, 10], [48, 50]]


def slow_start(db, config, when=None):
    """DMs per hour after a spam block. "slow_after_block" is a list of [hours, DMs per hour]:
    until 24 hours after the block ended send 10 an hour, until 48 send 50, then your usual limit."""
    ended = float(get_info(db, "blocked_until") or 0)
    if not ended:
        return META_MAX
    hours = ((when or time.time()) - ended) / 3600
    for until, per_hour in sorted(config.get("slow_after_block", SLOW_AFTER_BLOCK)):
        if hours < until:
            return int(per_hour)
    return META_MAX


def is_quiet(config):
    """True during the hours when nothing should be sent, like [1, 6] for 1 to 6 AM, and before
    "start_sending_at" if there is one."""
    start_at = config.get("start_sending_at")
    if start_at and time.time() < datetime.fromisoformat(start_at).timestamp():
        return True
    return in_quiet_hours(config, time.time())


def in_quiet_hours(config, when):
    if not config.get("quiet_hours"):
        return False
    start, end = config["quiet_hours"]
    hour = datetime.fromtimestamp(when, zoneinfo.ZoneInfo(config.get("time_zone", "UTC"))).hour
    return start <= hour < end if start <= end else hour >= start or hour < end


def seconds_between(db, config):
    """A random wait before the next DM, so they don't go out in a burst."""
    return random.uniform(*gap_range(slow_start(db, config), config))


def gap_range(pace, config):
    """The shortest and longest wait. "seconds_between_dms" is both, like [18, 22], or one usual
    number. After a spam block the DMs are spread over the whole hour instead, if that's slower."""
    usual = config.get("seconds_between_dms", 2)
    low, high = usual if isinstance(usual, list) else (0.75 * float(usual), 1.5 * float(usual))
    if pace < META_MAX:
        # a bit under an even share, so it doesn't fall behind
        share = 0.9 * 3600 / max(1, min(pace, int(config.get("max_dms_per_hour", SAFE_MAX))))
        if share > (low + high) / 2:
            return share * 2 / 3, share * 4 / 3
    return low, high


def limit_name(db):
    """Page DMs and direct DMs have separate limits at Meta, so what autodm learned about one
    doesn't slow down the other."""
    page = find_page(db, load_token(db), get_info(db, "user_id"))
    return "page" if page else "learned"


def allowed_per_hour(db, config):
    """Your own limit, or less for a while if Instagram said that was too many."""
    return most_per_hour(db, config, limit_name(db), time.time())


def most_per_hour(db, config, route, when):
    most = min(int(config.get("max_dms_per_hour", SAFE_MAX)), slow_start(db, config, when), SAFE_MAX)
    learned, learned_at = get_info(db, f"{route}_limit"), get_info(db, f"{route}_at")
    if not learned:
        return most
    hours = (when - float(learned_at)) / 3600
    return int(min(most, float(learned) * 1.25 ** max(0, min(hours, 100))))


def check_once(db, config, send=True, limit=None):
    """Look for new comments, then work through the waiting list, oldest first.
    Returns how many DMs were sent (or would be)."""
    token, user_id = load_token(db), get_info(db, "user_id")
    state["more"], slowed, found, began = False, None, [], time.time()
    if send:
        send_due_replies(db, config, token)
    try:
        found = look_for_comments(db, token, config, save=send)
    except ApiError as e:  # DMs have a separate limit, so keep sending those
        if not send or not waiting(db) or e.app_wide:
            raise
        slowed = e
    queue = db.execute("""SELECT id, post, person, username, keyword, code, created
        FROM comments WHERE status IN ('pending','retry') AND due<=? ORDER BY created""",
                       (time.time(),)).fetchall()
    testers = testers_now(db)
    if testers and send:  # your own test accounts don't wait in line
        queue.sort(key=lambda row: row[3] not in testers)
    if not send:
        queue = sorted(queue + [(r[0], r[1], r[2], r[5], r[6], r[7], r[8]) for r in found],
                       key=lambda row: row[6])
    count, failures, planned = 0, 0, set()
    for comment_id, post_id, person, username, word, code, created in queue:
        comment = {"id": comment_id, "username": username, "from": {"id": person}, "keyword": word}
        if created < time.time() - REPLY_WINDOW:
            if send:
                set_status(db, comment_id, "expired")
                alert(db, "expired", "**Someone missed their DM.** Meta only allows 7 days after a "
                      f"comment, and time ran out. {waiting(db)} people are still waiting.")
                log(f"Ran out of time to DM {name_of(comment)}. Meta only allows 7 days.")
            continue
        rule = find_rule(config["rules"], word, code)
        if rule is None:  # paused or removed, so keep them waiting in case it's back
            continue
        if already_messaged(db, post_id, comment, rule["message"]) or not planned.isdisjoint(
                plan_keys(comment, post_id, rule)):
            if send:
                set_status(db, comment_id, "skipped")
            continue
        if not send:
            log(f'Would DM {name_of(comment)}, who commented "{word}"')
            count += 1
            planned |= plan_keys(comment, post_id, rule)
            continue
        if blocked_until(db):
            if time.time() - state["told"] > 6 * 3600:
                state["told"] = time.time()
                log("Not sending anything until Meta's block is over. Trying again in "
                    f"{(blocked_until(db) - time.time()) / 3600:.1f} hours. {waiting(db)} waiting.")
            break
        if is_quiet(config) and not limit:
            break
        most = allowed_per_hour(db, config)
        if sent_lately(db) >= most:
            if time.time() - state["told"] > 1800:
                state["told"] = time.time()
                log(f"Sent {most} DMs in the last hour, which is the limit for now. "
                    f"{waiting(db)} waiting. They'll all go out later.")
            break
        if percent_used("sending DMs") >= NEARLY_OUT:
            if time.time() - state["told"] > 1800:
                state["told"] = time.time()
                log(f"Using {percent_used('sending DMs'):.0f}% of Instagram's limit for DMs. "
                    f"{waiting(db)} waiting. They'll all go out later.")
            break
        if count >= BATCH or (count and time.time() - began > PASS_TIME):
            state["more"] = True
            break
        if deliver(db, token, user_id, comment, post_id, rule["message"].strip(), greeting_for(db, config, comment_id)):
            count, failures = count + 1, 0
            log(f"Sent a DM to {name_of(comment)}")
            if created >= float(get_info(db, "started")) or get_info(db, "catch_up_replies") != "no":
                reply_later(db, config, token, comment, now=bool(limit))
            time.sleep(seconds_between(db, config))
            send_due_replies(db, config, token)
        else:
            failures += 1
            if failures == 5:
                log("Five DMs in a row failed, so taking a break. Nobody is skipped.")
                alert(db, "failing", "**DMs are failing.** Five in a row didn't go through. autodm keeps "
                      "trying, and nobody is skipped.")
                break
        if limit and count >= limit:
            break
    if slowed:
        raise slowed
    return count


def waiting_comments(token, db, post_id):
    """Comments on the waiting list, fetched again because their text isn't saved."""
    rows = db.execute("SELECT id FROM comments WHERE post=? AND status IN "
                      "('pending','retry','failed')", (post_id,)).fetchall()
    found = []
    for (comment_id,) in rows[:50]:
        try:
            found.append(call("GET", comment_id, token,
                              {"fields": "id,text,timestamp,username,from"}))
        except ApiError:
            continue
    return [c for c in found if c.get("text") and c.get("timestamp")]


def read_missed(db, config, path):
    """Read the list, leaving out anyone who can't or shouldn't get a DM."""
    posts, _ = watched_posts(load_token(db), get_info(db, "user_id"), config)
    post_ids = {post["code"]: post["id"] for post in posts}
    people, seen, left_out = [], set(), {}
    try:
        with open(path, encoding="utf-8-sig", newline="") as f:
            rows = list(csv.DictReader(f))
        for row in rows:
            code, username = shortcode(row["post"]) or row["post"], row["username"].lstrip("@").lower()
            comment = {"id": row["comment_id"].strip(), "username": username}
            created = float(row["time"])
            rule = next((rule for rule in config["rules"]
                         if rule.get("post") and shortcode(rule["post"]) == code), None)
            if not comment["id"].isdigit() or not username:
                raise ValueError
            if rule is None or code not in post_ids:
                reason = "no active post in config.json"
            elif created < time.time() - REPLY_WINDOW:
                reason = "over 7 days old"
            elif (username == get_info(db, "username").lower() or (code, username) in seen
                    or already_messaged(db, post_ids[code], comment, rule["message"])):
                reason = "already got the DM"
            elif is_done(db, comment["id"]) and status_of(db, comment["id"]) != "skipped":
                reason = "already on the waiting list, or tried before"
            else:
                seen.add((code, username))
                people.append((comment, post_ids[code], code, created, rule))
                continue
            left_out[reason] = left_out.get(reason, 0) + 1
    except OSError:
        raise Stop(f"Couldn't open {path}.")
    except (KeyError, TypeError, ValueError, AttributeError):
        raise Stop("The list needs the columns post, username, time (in seconds) and comment_id.")
    return sorted(people, key=lambda person: person[3]), left_out


def answer_missed(db, config, path):
    """Instagram leaves some comments out of what autodm can read, but a DM only needs the
    comment's ID. Try one person first, then put the rest on the waiting list."""
    people, left_out = read_missed(db, config, path)
    for reason, count in left_out.items():
        print(f"Leaving out {count}: {reason}")
    if not people:
        raise Stop("Nobody on the list needs a DM.")
    comment, post_id, code, _, rule = people[0]
    comment["keyword"], greeting = rule["keywords"][0], next_greeting(db, config)
    print(f"{len(people)} people to DM. The first is {name_of(comment)} on post {code}:\n\n"
          f"{greeting}\n\n{rule['message']}\n")
    if input(f"DM {name_of(comment)} as a test? Type yes: ").strip().lower() != "yes":
        raise Stop("Nothing was sent.")
    if not deliver(db, load_token(db), get_info(db, "user_id"), comment, post_id, rule["message"].strip(), greeting):
        set_status(db, comment["id"], "failed")
        raise Stop("Instagram refused the test, so nobody else was DMed.")
    print("Instagram accepted the DM.")
    reply_publicly(db, config, load_token(db), comment)
    rest = people[1:]
    if not rest or input(f"DM the other {len(rest)} too? Type yes: ").strip().lower() != "yes":
        raise Stop("Nobody else was DMed.")
    with db:
        db.executemany("""INSERT INTO comments
            (id, post, person, status, time, username, keyword, code, created)
            VALUES (?,?,?,'pending',?,?,?,?,?)
            ON CONFLICT(id) DO UPDATE SET status='pending', due=0, keyword=excluded.keyword,
            code=excluded.code, created=excluded.created""",
                       [(person["id"], post_id, username_of(person), time.time(), username_of(person),
                         rule["keywords"][0], code, created)
                        for person, post_id, code, created, rule in rest])
    print(f"{len(rest)} people are on the waiting list. If autodm is running, the first DMs go out "
          "within a few minutes.")
    return 0


def send_to(db, config, text):
    """DM one chosen comment, even if it was posted before setup."""
    if not text.strip():
        raise Stop('Say which comment, like: python3 autodm.py send "link please"')
    token, user_id = load_token(db), get_info(db, "user_id")
    rules = config["rules"]
    posts, _ = watched_posts(token, user_id, config)
    matches = []
    for post in posts:
        for c in new_comments(token, db, post["id"], time.time() - REPLY_WINDOW, True) + [
                c for c in waiting_comments(token, db, post["id"])]:
            rule = find_rule(rules, c.get("text"), post["code"])
            if rule and text.strip().casefold() in c["text"].casefold():
                matches.append((post, c, rule))
    if len(matches) != 1:
        for post, c, _ in matches:
            print(f'  {post["code"]}: "{c["text"]}"')
        raise Stop(f"Found {len(matches)} matching comments that haven't been answered, "
                   "but need exactly 1. Nothing was sent.")
    post, comment, rule = matches[0]
    when = datetime.fromtimestamp(comment_time(comment)).strftime("%b %d %H:%M")
    comment["keyword"], greeting = find_match(rules, comment["text"], post["code"])[1], next_greeting(db, config)
    print(f'Comment: "{comment["text"]}" ({when}, post {post["code"]})\n\n{greeting}\n\n{rule["message"]}\n')
    if already_messaged(db, post["id"], comment, rule["message"]):
        print(f"Note: {name_of(comment)} already got this DM.")
    if input("Send this DM? Type yes: ").strip().lower() != "yes":
        raise Stop("Nothing was sent.")
    if not deliver(db, token, user_id, comment, post["id"], rule["message"].strip(), greeting):
        return False
    print("Instagram accepted the DM.")
    reply_publicly(db, config, token, comment)
    return True


def check_token(db):
    """List the token's permissions, asking Instagram in two different ways."""
    token = load_token(db)
    needed = ["instagram_basic", "instagram_manage_comments", "instagram_manage_messages"]
    if not is_system(token):
        needed = ["instagram_business_" + n.replace("instagram_", "") for n in needed]
    granted = None
    try:
        info = call("GET", "debug_token", token, {"input_token": token})["data"]
        granted = set(info.get("scopes") or [])
    except (ApiError, Stop, KeyError) as e:
        print(f"First check didn't work: {str(e).replace(token, '[token]')}")
    if not granted:
        try:
            reply = call("GET", "me/permissions", token)
            granted = {p["permission"] for p in reply["data"] if p.get("status") == "granted"}
        except (ApiError, Stop, KeyError) as e:
            print(f"Second check didn't work: {str(e).replace(token, '[token]')}")
    if not granted:
        print("Couldn't read this token's permissions.")
        return 1
    for name in needed:
        print(f"  {'yes' if name in granted else 'NO '}  {name}")
    if is_system(token):
        for name in PAGE_PERMISSIONS:
            print(f"  {'yes' if name in granted else 'no '}  {name} (for the bigger DM limit)")
        print("DMs go through your Facebook Page." if find_page(db, token, get_info(db, "user_id"))
              else "No linked Facebook Page found, so DMs have a limit of about 30 an hour.")
    print(f"{waiting(db)} people are waiting for a DM.")
    if blocked_until(db):
        print("Meta blocked this account for a while, because it looked like spam. autodm tries again "
              f"in {(blocked_until(db) - time.time()) / 3600:.1f} hours.")
    print(f"Meta says you've used {usage['percent']:.0f}% of your hourly limit.")
    if set(needed) <= granted:
        print("The token has everything. If DMs still fail, the limit is on the app itself.")
        return 0
    print("The token is missing something. Generate a new one with every box above ticked, "
          "then run setup again.")
    return 1


def status_of(db, comment_id):
    row = db.execute("SELECT status FROM comments WHERE id=?", (comment_id,)).fetchone()
    return row[0] if row else None


def explain(db, config):
    """Say what Instagram returned and why each recent comment was passed over."""
    token = load_token(db)
    user_id, username = get_info(db, "user_id"), get_info(db, "username")
    cutoff = max(float(get_info(db, "started")), time.time() - REPLY_WINDOW)
    rules = config["rules"]
    posts, _ = watched_posts(token, user_id, config)
    print("\nWhat Instagram showed the script:")
    for post in posts:
        total = call("GET", post["id"], token, {"fields": "comments_count"}).get("comments_count")
        page = call("GET", f"{post['id']}/comments", token,
                    {"fields": "id,text,timestamp,username,from", "limit": 50})
        comments = page.get("data", [])
        print(f"Post {post['code']}: {total} comment(s) in total, {len(comments)} readable")
        if total and not comments:
            print("  Instagram is hiding the comments. Your Meta app probably needs to be "
                  "published, or the token needs comment access.")
        started = datetime.fromtimestamp(float(get_info(db, "started")))
        print(f"  Setup was {started:%b %d %H:%M}. Newest comments:")
        for c in sorted(comments, key=comment_time, reverse=True)[:5]:
            rule = find_rule(rules, c.get("text"), post["code"])
            if person_of(c) == user_id or name_of(c) == f"@{username.lower()}":
                why = "skipped, it's your own account"
            elif is_done(db, c["id"]):
                why = {"sent": "got the DM", "pending": "waiting for a DM",
                       "retry": "DM failed, will try again", "failed": "can't get a DM",
                       "expired": "over 7 days old"}.get(status_of(db, c["id"]),
                                                         "skipped, already handled")
            elif comment_time(c) < cutoff:
                why = "skipped, posted before setup or over 7 days ago"
            elif not rule:
                why = "skipped, no keyword"
            elif already_messaged(db, post["id"], c, rule["message"]):
                why = "skipped, this person already got the DM"
            else:
                why = "would get a DM"
            when = datetime.fromtimestamp(comment_time(c)).strftime("%b %d %H:%M")
            print(f'  {when} {name_of(c)} "{c.get("text")}": {why}')


def read_every_way(token, post_id):
    """Read a post's comments in each way Meta offers, following every page to the end.
    An empty page isn't the end, because Meta removes hidden comments after picking a page."""
    details = "id,text,timestamp,username,from,hidden"
    ways = {
        "normal": (f"{post_id}/comments", {"fields": details + ",replies{id}", "limit": 50}),
        "small pages": (f"{post_id}/comments", {"fields": details, "limit": 10}),
        "ids only": (f"{post_id}/comments", {"fields": "id", "limit": 50}),
        "through the post": (post_id, {"fields": f"comments.limit(50){{{details}}}"}),
    }
    results = {}
    for way, (path, params) in ways.items():
        found, after, empty_pages = {}, None, 0
        try:
            for _ in range(100):
                page_params = {**params, **({"after": after} if after else {})}
                if after and path == post_id:
                    page_params = {"fields": f"comments.limit(50).after({after}){{{details}}}"}
                page = call("GET", path, token, page_params)
                if path == post_id:
                    page = page.get("comments", {})
                found.update((comment["id"], comment) for comment in page.get("data", []))
                empty_pages += not page.get("data")
                following = page.get("paging", {}).get("cursors", {}).get("after")
                if not following or following == after:
                    break
                after = following
            results[way] = (found, f"{len(found)} comments, {empty_pages} empty pages")
        except (ApiError, NoPermission) as e:
            results[way] = (found, f"{len(found)} comments, then: {str(e).splitlines()[0]}")
    return results


def find_hidden(db, config):
    """Compare Instagram's own comment count with the comments it lets autodm read."""
    token = load_token(db)
    posts, _ = watched_posts(token, get_info(db, "user_id"), config)
    for post in posts:
        total = call("GET", post["id"], token, {"fields": "comments_count"}).get("comments_count", 0)
        results = read_every_way(token, post["id"])
        comments = {}
        for found, _ in results.values():
            for comment_id, comment in found.items():
                comments[comment_id] = {**comments.get(comment_id, {}), **comment}
        replies = sum(len(comment.get("replies", {}).get("data", [])) for comment in comments.values())
        log(f"Hidden check, post {post['code']}: Instagram counts {total}. Readable: "
            f"{len(comments)} comments and {replies} replies. "
            f"Not readable: {max(0, total - len(comments) - replies)}.")
        for way, (_, summary) in results.items():
            log(f"Hidden check, {way}: {summary}")
        marked = [name_of(c) for c in comments.values() if c.get("hidden")]
        log(f"Hidden check, readable but marked hidden: {', '.join(marked) or 'none'}")
        missed = []
        for comment in comments.values():
            rule = find_rule(config["rules"], comment.get("text"), post["code"])
            if (rule and person_of(comment) != get_info(db, "user_id")
                    and not already_messaged(db, post["id"], comment, rule["message"])):
                missed.append(f"{name_of(comment)} ({comment['timestamp'][:10]})")
        log(f"Hidden check, readable with a keyword but no DM: {', '.join(missed) or 'none'}")


def find_page(db, token, user_id):
    """The Facebook Page linked to this Instagram account, if the token can use it. Meta counts
    DMs sent through a Page against a much bigger limit than DMs sent the other way."""
    if not is_system(token):
        return None
    if page_cache["token"] == token and time.time() - page_cache["time"] < 3600:
        return page_cache["page"]
    page, username = None, (get_info(db, "username") or "").lower()
    page_ids = []
    # a Page whose access comes from the linked Instagram account is only in the second list
    for path in ("me/accounts", "me/assigned_pages"):
        try:
            page_ids += [found["id"] for found in
                         call("GET", path, token, {"fields": "id", "limit": 100}).get("data", [])]
        except (ApiError, NoPermission, KeyError):
            pass  # no permission to see it
    for page_id in dict.fromkeys(page_ids):
        try:
            found = call("GET", page_id, token, {
                "fields": "access_token,instagram_business_account{id,username}"})
        except (ApiError, NoPermission):
            continue
        account = found.get("instagram_business_account") or {}
        same = str(account.get("id")) == str(user_id) or (
            username and (account.get("username") or "").lower() == username)
        if same and found.get("access_token"):
            page = {"id": page_id, "token": found["access_token"]}
            break
    page_cache.update(token=token, time=time.time(), page=page)
    return page


def next_greeting(db, config):
    """The next line from "dm_greetings", going down the list and then starting over."""
    greetings = config.get("dm_greetings") or []
    if not greetings:
        return ""
    turn = int(get_info(db, "greeting_turn") or 0) % len(greetings)
    set_info(db, "greeting_turn", turn + 1)
    return greetings[turn].strip()


def greeting_for(db, config, comment_id):
    """The greeting this person got on the first try, or a new one. If a try times out, the DM may
    have arrived anyway, so a second try has to send the same words."""
    row = db.execute("SELECT greeting FROM comments WHERE id=?", (comment_id,)).fetchone()
    if row and row[0] is not None:
        return row[0]
    greeting = next_greeting(db, config)
    with db:
        db.execute("UPDATE comments SET greeting=? WHERE id=?", (greeting, comment_id))
    return greeting


def fill_in(text, name, keyword):
    return text.replace("{name}", name).replace("{keyword}", keyword)


def page_off(reason):
    log(f"Couldn't send through your Facebook Page, so using the direct way for the next hour: {reason}")
    page_cache.update(page=None, time=time.time())


LINK = re.compile(r"(?:https?://)?(?:[\w-]+\.)+[a-z]{2,}(?:/[^\s]*)?", re.IGNORECASE)


def button_words(config, keyword):
    """A rule's own "link_button" wins over the one for every rule, so it can be tried on one post first."""
    for rule in config.get("rules", []):
        if any(str(word).lower() == (keyword or "").lower() for word in rule.get("keywords", [])):
            if "link_button" in rule:
                return rule["link_button"].strip()
            break
    return config.get("link_button", "").strip()


def with_button(words, message):
    """The DM as a message with a button that opens its link, or None to send plain text.
    The link comes out of the text, since the button opens it."""
    if not words:
        return None
    links = [found for found in LINK.finditer(message) if "/" in found.group() or "://" in found.group()]
    if len(links) != 1:  # with no link, or several, it can't pick one for the button
        return None
    link = links[0].group().rstrip(".,!?)")
    url = link if "://" in link else "https://" + link
    text = message.replace(link, "").strip()
    text = re.sub(r"[ \t]*:?[ \t]*$", "", text, flags=re.MULTILINE).strip() or words
    if not url.startswith("https://") or len(text) > 640:  # buttons only open https, and the text has a limit
        return None
    return {"attachment": {"type": "template", "payload": {
        "template_type": "button", "text": text,
        "buttons": [{"type": "web_url", "url": url, "title": words}]}}}


def send_button(db, token, user_id, comment, message):
    """Try once, the same way the text would go. Returns False if Instagram won't take the
    button, so the caller sends plain text instead."""
    page = find_page(db, token, user_id)
    body = {"recipient": {"comment_id": comment["id"]}, "message": message}
    try:
        if page:
            call("POST", f"{page['id']}/messages", page["token"], body=body)
        else:
            call("POST", f"{user_id}/messages", token, body=body)
        return True
    except ApiError as e:
        # these would happen to plain text too, so they're handled the usual way
        if e.rate_limited or e.blocked or e.about_person or e.temporary or e.code is None:
            raise
        reason = str(e).splitlines()[0]
        log(f"Instagram wouldn't send the link button, so this DM goes as plain text: {reason}")
        set_info(db, "no_link_button", time.time())
        alert(db, "link_button", "**Instagram won't send link buttons in comment replies.** "
                                 f"DMs are going out as plain text instead. ({reason})")
        return False


def send_dm(db, token, user_id, comment, message):
    """Send through the Page if there is one. If Meta won't allow that, use the direct way."""
    name = f"@{username_of(comment)}" if username_of(comment) else "there"
    message = fill_in(message, name, comment.get("keyword") or "your comment")
    try:
        config = load_config()
    except Stop:
        config = {}
    refused = time.time() - float(get_info(db, "no_link_button") or 0) < 7 * 86400  # try again after a week
    button = None if refused else with_button(button_words(config, comment.get("keyword")), message)
    if button and send_button(db, token, user_id, comment, button):
        return
    body = {"recipient": {"comment_id": comment["id"]}, "message": {"text": message}}
    page, began = find_page(db, token, user_id), time.time()
    if page:
        try:
            try:
                call("POST", f"{page['id']}/messages", page["token"], body=body)
            except BadToken:  # the Page has its own token, so get a new one
                page_cache["token"] = None
                page = find_page(db, token, user_id)
                if not page:
                    raise
                call("POST", f"{page['id']}/messages", page["token"], body=body)
        except (ApiError, NoPermission) as e:
            # the direct way is only for when the Page isn't allowed to send. after anything else the
            # DM may have gone out already, or would be refused the same way
            if isinstance(e, ApiError) and (e.rate_limited or e.blocked or e.about_person
                                            or e.temporary or e.code is None):
                raise
            # "Invalid parameter" can also mean this one person is gone, so the direct way decides
            # whether it was the Page. the Page only stays off if the direct way gets further
            reason = str(e).splitlines()[0]
            try:
                call("POST", f"{user_id}/messages", token, body=body)
            except ApiError as direct:
                if direct.about_person:
                    log(f"Your Facebook Page couldn't reach this person either ({reason}), so the Page is fine.")
                else:
                    page_off(reason)
                raise
            page_off(reason)
            alert(db, "page", "**Meta refused your Facebook Page.** DMs are going out the slower way for now.")
            if get_info(db, "dm_route") == "page":
                set_info(db, "dm_route", "direct")
            return
        else:
            if get_info(db, "dm_route") != "page":  # the old figures were for the other limit
                set_info(db, "dm_route", "page")
                set_info(db, "page_since", began)
                with db:
                    db.execute("DELETE FROM dm_usage")
                log("Sending DMs through your Facebook Page, which has a bigger limit.")
            return
    call("POST", f"{user_id}/messages", token, body=body)
    if get_info(db, "dm_route") == "page":
        set_info(db, "dm_route", "direct")


def deliver(db, token, user_id, comment, post_id, message, greeting=""):
    """Send one DM. Only the message is remembered, so a different greeting on top doesn't
    make it count as a new one."""
    if blocked_until(db):
        raise Stop("Meta blocked this account for a while, because it looked like spam. Try again in "
                   f"{(blocked_until(db) - time.time()) / 3600:.1f} hours.")
    began = time.time()
    try:
        send_dm(db, token, user_id, comment, f"{greeting}\n\n{message}" if greeting else message)
    except (ApiError, NoPermission) as e:
        if getattr(e, "blocked", False):
            note_block(db, links=e.no_links)
            raise
        if getattr(e, "rate_limited", False):
            # Meta's real limit is lower than expected, so aim under it from now on
            lately, route = sent_lately(db), limit_name(db)
            if lately or route != "page":  # before the first Page DM there's nothing to learn from
                set_info(db, f"{route}_limit", max(20, int(lately * 0.8)))
                set_info(db, f"{route}_at", time.time())
            note_dm_usage(db, refused=True)
            raise
        worked_before = sent_since(db, 0)
        if isinstance(e, NoPermission) and not worked_before:
            raise
        subcode = getattr(e, "subcode", None)
        if subcode == 2534001 and not worked_before:
            raise Stop(ACCESS_HELP)
        if subcode == 2534023:  # it went out earlier, but the answer got lost
            record(db, comment, post_id, "sent", message)
            return True
        tries, known = attempts(db, comment["id"]) + 1, getattr(e, "code", None) is not None
        hopeless = tries >= TRIES.get(subcode, MAX_TRIES) and known  # no connection isn't their fault
        record(db, comment, post_id, "failed" if hopeless else "retry")
        wait = DAY if subcode == NOT_FOR_THEM else min(6 * 3600, 300 * 2 ** min(tries - 1, 10))
        if not hopeless:
            set_status(db, comment["id"], "retry", time.time() + wait)
        reason = str(e).split("\n")[0] + (f" ({e.code}/{subcode})" if known else "")
        log(f"DM to {name_of(comment)} failed, " + ("giving up" if hopeless else
            f"trying again in {wait // 60} minutes") + f": {reason}")
        return False
    took = time.time() - began
    record(db, comment, post_id, "sent", message)
    if get_info(db, "tell_when_back") == "yes":
        set_info(db, "tell_when_back", "no")
        set_info(db, "alert_back", 0)
        tried = float(get_info(db, "blocked_hours") or BLOCK_HOURS)
        alert(db, "back", f"**DMs are working again.** The try after {hours_text(tried)} worked. "
              f"{waiting(db)} people are still waiting, and autodm is sending up to "
              f"{status_now(db)['limit']} an hour for now.")
    note_dm_usage(db)
    links = len(re.findall(r"https?://", message))
    log(f"DM timing: {took:.1f} seconds, {links} link(s), {len(message)} characters, "
        f"{percent_used('sending DMs'):.0f}% of the DM limit used")
    return True


def reply_later(db, config, token, comment, now=False):
    """Wait a few minutes before the public reply, so each DM isn't followed by a comment
    within seconds."""
    one_in = int(config.get("reply_to_one_in", 1))
    if not one_in or (not now and random.randrange(one_in)):
        return
    # no public replies while it's still sending slowly after a spam block
    if slow_start(db, config) < META_MAX:
        return
    # at least this long, and at most 6 times as long: 5 to 30 minutes
    wait = 0 if now else float(config.get("seconds_before_reply", 300)) * random.uniform(1, 6)
    if wait <= 0:
        return reply_publicly(db, config, token, comment)
    with db:
        db.execute("INSERT OR REPLACE INTO replies VALUES (?,?,?)",
                   (comment["id"], username_of(comment), time.time() + wait))


def send_due_replies(db, config, token):
    for comment_id, username, due in db.execute(
            "SELECT id, username, due FROM replies WHERE due<=? ORDER BY due", (time.time(),)).fetchall():
        if blocked_until(db) or is_quiet(config):
            return
        with db:  # removed first, so a crash can't post the same reply twice
            db.execute("DELETE FROM replies WHERE id=?", (comment_id,))
        if due > time.time() - 2 * DAY:
            problem = reply_publicly(db, config, token, {"id": comment_id, "username": username})
            if isinstance(problem, ApiError) and problem.rate_limited and not problem.blocked:
                with db:  # everything waits now, and this reply goes out later
                    db.execute("INSERT OR REPLACE INTO replies VALUES (?,?,?)",
                               (comment_id, username, time.time() + 3600))
                raise problem
            if isinstance(problem, BadToken):
                raise problem


def reply_publicly(db, config, token, comment):
    """Post one of the short replies under the comment, but only if the DM went out.
    A problem here is only reported and returned, because the DM is what matters."""
    if status_of(db, comment["id"]) != "sent":
        return
    if not config["public_replies"] or not int(config.get("reply_to_one_in", 1)) or percent_used("public replies", "checking comments") >= SLOW_DOWN:
        return
    text = random.choice(config["public_replies"])
    parent = db.execute("SELECT parent FROM comments WHERE id=?", (comment["id"],)).fetchone()[0]
    if parent and username_of(comment):  # the whole thread sees it, so say who it's for
        text = f"@{username_of(comment)} {text}"
    try:
        call("POST", f"{parent or comment['id']}/replies", token, body={"message": text})
        log(f'Replied "{text}" to {name_of(comment)}')
    except (ApiError, Stop) as e:
        log(f"The DM was sent, but the public reply failed: {e}")
        if getattr(e, "blocked", False):
            note_block(db)
        return e


def setup(db):
    print("Paste your Instagram access token and press Enter.")
    token = getpass.getpass("Token (it stays hidden as you paste): ")
    token = "".join(token.split()).strip("\"'")
    if not token:
        raise Stop("No token entered.")
    print(f"Got {len(token)} characters.")
    if len(token) < 60:
        raise Stop("That's too short to be an access token. It may be the app secret or "
                   "app ID, or only part of the token. Copy the whole token and try again.")
    if not token.startswith(("IG", "EAA")):
        print("Note: tokens usually start with EAA or IG, and this one doesn't.")
    user_id, username = get_account(token)
    save_token(db, token)
    set_info(db, "user_id", user_id)
    set_info(db, "username", username)
    if not get_info(db, "started"):
        set_info(db, "started", time.time())
    print(f"Connected to @{username}. Only comments made after setup will get a DM.")
    if is_system(token) and not find_page(db, token, user_id):
        print("No linked Facebook Page found, so autodm can send about 30 DMs an hour. The setup "
              "guide shows how to link one for a much bigger limit.")


def is_valid_update():
    try:
        with open(__file__, encoding="utf-8") as f:
            compile(f.read(), __file__, "exec")
        return True
    except (OSError, SyntaxError, ValueError):
        log("The new version of autodm.py has a mistake in it, so keeping the old one.")
        return False


def follow_rewritten_history():
    """A normal pull stops working if commits on GitHub were edited or squashed. Match
    GitHub again, but only if nothing was changed on the server itself."""
    def git(*args):
        return subprocess.run(["git", *args], cwd=HERE, capture_output=True, text=True, timeout=60)
    try:
        if git("merge-base", "--is-ancestor", "HEAD", "@{u}").returncode != 1:
            return
        head, seen = git("rev-parse", "HEAD").stdout.strip(), git("reflog", "show", "@{u}", "--format=%H")
        if head not in seen.stdout.split() or git("diff", "--quiet", "HEAD").returncode:
            return
        if git("reset", "--hard", "--quiet", "@{u}").returncode == 0:
            log("Caught up with the edited history on GitHub.")
    except (OSError, subprocess.SubprocessError):
        pass


def run(db):
    log(f"Watching comments on @{get_info(db, 'username')}. Press Ctrl+C to stop.")
    problem, pace, strikes, misses = None, None, 0, 0
    reported, reported_at = None, 0
    started_with = os.path.getmtime(__file__)
    threading.Thread(target=keep_reporting, daemon=True).start()
    while True:
        if os.environ.get("INVOCATION_ID"):
            follow_rewritten_history()
        if os.environ.get("INVOCATION_ID") and os.path.getmtime(__file__) != started_with:
            started_with = os.path.getmtime(__file__)
            if is_valid_update():  # on the server, switch to new code by itself
                log("autodm was updated. Restarting.")
                os.execv(sys.executable, [sys.executable, os.path.abspath(__file__), "run"])
        pause = 60
        try:
            config = load_config()  # read every time, so changes apply without a restart
            if problem:
                log("config.json is fixed. Carrying on.")
            problem = None
        except Stop as e:
            if str(e) != problem:
                log(f"Not sending anything until this is fixed: {e}")
                alert(db, "settings", f"**DMs are stopped.** There's a problem in the settings: {e}")
            problem = str(e)
            time.sleep(pause)
            continue
        pause = int(config.get("check_every_seconds", 180))
        move_block(db, config)
        if resting_until(db):  # a restart can't cut the wait short
            time.sleep(min(60, max(1, resting_until(db) - time.time())))
            continue
        try:
            check_once(db, config)
            strikes = misses = 0
            report = "; ".join(f"{what}: {kind}" for what, kind in sorted(usage_kinds.items()))
            kinds = re.sub(r"\d+(\.\d+)?%", "", report)
            if kinds != reported or time.time() - reported_at > 6 * 3600:
                reported, reported_at = kinds, time.time()
                log(f"Meta's limits in use: {report}")
            if state["more"]:
                pause = 10
            elif state["posts"] > 5:  # each post costs a call, so look less often
                pause = max(pause, 300)
        except ApiError as e:
            if blocked_until(db):
                log(f"Meta's exact words: {e.details()}")
            elif e.rate_limited:
                # 15 minutes, then 30, 60 and 120 if it keeps happening
                strikes = min(strikes + 1, 4)
                # plus a bit extra at random, so it isn't always on the same minute
                pause = max(900 * 2 ** (strikes - 1), min(usage["wait"], 240) * 60) * random.uniform(1, 1.2)
                set_info(db, "resting_until", time.time() + pause)
                log(f"Instagram asked us to slow down. Waiting {pause / 60:.0f} minutes. "
                    f"{waiting(db)} people are on the waiting list. "
                    f"Meta's exact words: {e.details()}")
                if strikes == 3:
                    alert(db, "limit", "**DMs are slow.** Meta keeps asking autodm to wait. "
                          f"{waiting(db)} people are waiting.")
                continue
            else:
                log(f"Will try again shortly: {e}")
                misses += 1
                if misses == 10:
                    alert(db, "reading", "**autodm can't read your comments.** The last 10 tries failed. "
                          f"It keeps trying. Instagram said: {str(e).splitlines()[0][:300]}")
        percent = percent_used("checking comments", "finding posts", "public replies")
        now_pace = "wait" if percent >= NEARLY_OUT else "slow" if percent >= SLOW_DOWN else "normal"
        if now_pace != "normal":
            pause = max(pause, 900 if now_pace == "wait" else 300)
        if now_pace != (pace or "normal"):
            log(f"Using {percent:.0f}% of Instagram's limit for checking comments. " + {
                "wait": "Waiting 15 minutes.",
                "slow": "Checking every 5 minutes and skipping public replies for now.",
                "normal": "Back to normal speed."}[now_pace])
        pace = now_pace
        time.sleep(pause)


def main():
    command = sys.argv[1] if len(sys.argv) > 1 else ""
    if (command not in ("setup", "check", "preview", "test", "run", "send", "limit", "catch-up",
                        "hidden", "missed", "alerts", "dashboard", "retest")
            or len(sys.argv) != {"send": 3, "missed": 3, "retest": 3, "dashboard": 4}.get(command, 2)):
        print(__doc__)
        return 1
    db = open_db()
    try:
        if command == "setup":
            setup(db)
            return 0
        if command == "dashboard":
            connect_dashboard(db, sys.argv[2], sys.argv[3])
            return 0
        if command == "retest":
            for name, count in retest(db, sys.argv[2]).items():
                print(f"@{name}: forgot {count} DM(s). Leave a new comment to test.")
            return 0
        if command == "alerts":
            set_up_alerts(db)
            return 0
        if command == "check":
            return check_token(db)
        if command == "limit":
            print(describe_limit(db))
            return 0
        config = load_config()
        if not get_info(db, "started"):
            raise Stop("Run this first: python3 autodm.py setup")
        if command == "run":
            run(db)
        elif command == "hidden":
            find_hidden(db, config)
        elif command == "catch-up":
            return catch_up(db, config)
        elif command == "missed":
            return answer_missed(db, config, sys.argv[2])
        elif command == "send":
            return 0 if send_to(db, config, sys.argv[2]) else 1
        elif command == "preview":
            print(f"{check_once(db, config, send=False)} DM(s) would be sent. Nothing was sent.")
            explain(db, config)
        elif check_once(db, config, limit=1):
            print("It worked. Check that the DM arrived (it may be in Message Requests).")
        else:
            print("No DM was sent. Have someone else comment your keyword on a recent post, "
                  "wait a minute, and try again. If comments never show up, your Meta app "
                  "may need to be published (Live).")
    except (Stop, ApiError) as e:
        print(e)
        if command == "run":
            alert(db, "stopped", f"**autodm stopped.** {str(e)[:1200]}")
        return 1
    except Exception as e:
        if command == "run":
            alert(db, "stopped", f"**autodm crashed** ({type(e).__name__}). The log on your server says more.")
        raise
    except KeyboardInterrupt:
        print("\nStopped.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
