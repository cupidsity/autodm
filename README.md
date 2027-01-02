# autodm

Someone comments "guide" on your Instagram post, and autodm sends them the guide in a DM. It
uses Meta's official API, runs for free, and comes with a dashboard for managing your posts.

You'll need:

- A public Instagram **Business or Creator** account, and a Facebook account with a Page
  (it can be empty, and [it raises your DM limit](#how-many-dms-you-can-send))
- A GitHub account and a [Vercel](https://vercel.com) account (for the dashboard)
- A [Google Cloud](https://console.cloud.google.com) account with a card on it (for the free server)

## Set it up

### 1. Get your dashboard

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FREPO_OWNER%2Fautodm&repository-name=autodm&project-name=autodm&env=DASHBOARD_PASSWORD&envDescription=Pick%20a%20password%20for%20your%20dashboard%2C%2012%20characters%20or%20more)

The button makes your own copy of this repo and puts your dashboard online. **Untick "Create
private Git Repository"**, because your server needs to read it. It asks for one thing:
`DASHBOARD_PASSWORD`, a new password with 12 characters or more.

Your posts, keywords and DM text will be public in that repo. Your Instagram token never goes there.

### 2. Follow the setup steps

Open your new dashboard and log in. Setup is all you'll see until it's done. It walks you through the rest, with the links and
commands already filled in for you:

1. Make a GitHub token, so the dashboard can save your posts
2. Get your Instagram account ready and link a Facebook Page
3. Create your Meta app
4. Publish it
5. Make your Instagram token
6. Start your server by pasting one command into Google's Cloud Shell
7. Add your first post and test it

It checks your work as you go, so you'll know right away if something is off.

That's it. autodm keeps running with your computer off. It checks for comments about every
minute, and picks up changes from your dashboard within a few.

**Comments tab (optional):** the speech bubble at the top of the dashboard lists your 25 latest
posts and their comments. You can add a comment, reply, hide or unhide one, or delete one, and it
changes in Instagram right away. To turn it on, add `INSTAGRAM_TOKEN` in Vercel (the same token as
your server's `token.txt`) and redeploy. The token stays on Vercel and never reaches the browser.
Instagram doesn't let apps change a comment's words, so there's no edit.

## Good to know before you start

- **Just published your Meta app or made a token?** DMs may fail for 30 to 60 minutes. autodm
  keeps trying, and nobody is skipped.
- **Only comments made after setup get a DM.** To include the last 7 days, see
  [Answer older comments](#answer-older-comments).
- **What could cost money:** a second or bigger server, a region outside `us-west1`,
  `us-central1` or `us-east1`, more than 30 GB of disk, or sending more than 1 GB a month. Reports
  differ on whether the server's IP address is free, so set a $1 alert under **Billing > Budgets**
  and check your bill after a few days. Deleting the server stops its charges.

## Using it

- **A post with no link** covers all your recent posts.
- **Keywords** ignore capitals and only match whole words: "LINK pls" works, "linked" doesn't.
- **`link_button`** puts the DM's link on a button instead of in the text, like `"open the link"`
  (20 letters at most). Put it in one rule to try it on one post, or next to `rules` for every post.
  The DM needs exactly one link that starts with https. If Instagram won't send the button, autodm
  sends plain text instead, tells you on Discord, and tries the button again a week later.
- **Each person gets one DM per post,** even if they comment again.
- **Adding a post or a keyword** also answers people who already commented it in the last 7 days,
  as long as it was after setup. So does turning a paused post back on.
- **Drafts** stay in the browser you made them in. They aren't live and aren't on GitHub.
- **Public replies** are posted under a comment 5 to 30 minutes after that person's DM is sent. Change
  the list in your dashboard under **Settings**, or edit `public_replies` in `config.json`.
  Remove them all to only send DMs.
- **Greetings** (`dm_greetings` in `config.json`) are a list of first lines. Each DM starts with the next one, then your message.
  Change the list in your dashboard under **Settings**. Leave it empty to send only the message.
- **`{name}`** becomes the person's username and **`{keyword}`** becomes the word they commented, in
  greetings and messages.
- **`reply_to_one_in`** in `config.json` posts a public reply for about one person in that many. 1 replies to everyone,
  and 0 turns them off.
- **`start_sending_at`** holds everything until then, once, like `"2027-01-31T10:00:00-05:00"`. The end
  is your time zone.
- **`quiet_hours`** with **`time_zone`** sends nothing during those hours, like `[1, 6]` and
  `"America/New_York"` for 1 to 6 AM. Everyone waits until after.
- **A nicer address:** in Vercel, open **Settings > Domains > Add Existing** and type a name like
  `my-autodm.vercel.app`.

### When Instagram hides comments

**Use a different keyword for each post, and skip common ones like "link".** When a lot of people
comment the same word, Instagram can treat it as spam and hide those comments. autodm can't see a
hidden comment, so that person doesn't get a DM.

This happened on the account autodm was built for. A post showed 15 comments but only 4 were
visible, and all the hidden ones said "link". Switching to a word that fit the post worked.

To prevent it, pick a word about the post, like "recipe", "resume" or "setup".

If comments are already hidden:

1. Compare the comment count with what you can see. Your Instagram notifications still list the
   hidden ones.
2. Add a new keyword on your dashboard and put it in your caption. **Keep the old keyword too,** so
   people who already used it still get their DM if their comment comes back.
3. In Instagram, open **Settings > Hidden Words** and turn off **Hide comments** and **Advanced
   comment filtering**. You may see more spam, and hidden comments may not come back.
4. Message anyone who's still hidden yourself.

### Get alerts on Discord (optional)

autodm can message a Discord channel when it stops working, when Meta blocks sending, when someone
runs out of time, and when DMs start working again. You'll get at most one message every 6 hours
about the same problem, and they never include commenters' names.

1. In Discord, open the channel's settings, then **Integrations > Webhooks > New Webhook**. Click
   **Copy Webhook URL**. Treat it like a password, because anyone who has it can post there.
2. Run `python3 autodm.py alerts` where autodm is running, and paste the address. On your server:

```
gcloud compute ssh autodm --zone=us-central1-a --command="cd autodm && python3 autodm.py alerts" -- -t
```

You'll get a test message right away. If the server itself is off, it can't send an alert.

#### See how it's doing on your dashboard

**All posts** shows whether autodm is running, how many people are waiting, and how many DMs went out.
The server command in the setup steps connects it. If your server was set up before this, the
dashboard shows a command to run once. If your server stops answering, it says so after 15 minutes.

#### Check on it with /status

Type `/status` in your Discord server to see how many DMs are waiting, when they
should all be sent, how many went out, and whether
autodm is running. Only you can use it. The answer stays in the channel
like a normal message, so keep that channel private.

`/retest` lets your own test accounts get a DM again. Type their usernames, then leave a new comment.
They go first in line for a day. Without Discord, run `python3 autodm.py retest "name, name"`.

1. In the [Discord developer portal](https://discord.com/developers/applications), click **New
   Application** and name it.
2. Open **OAuth2**, tick `bot` and `applications.commands`, then open the link at the bottom and add
   the bot to your server. It doesn't need any permissions.
3. Open **Bot**, click **Reset Token** and copy the token.
4. Run this in Cloud Shell and paste the token when it asks:

```
gcloud compute ssh autodm --zone=us-central1-a --command="cd autodm && bash discord-setup.sh" -- -t
```

### Watch, update or change the token

Run these in Cloud Shell. Connect to the server first:

```
gcloud compute ssh autodm --zone=us-central1-a
```

| Command | What it does |
| --- | --- |
| `sudo journalctl -u autodm -f` | Shows what it's doing |
| `cd autodm && python3 autodm.py check` | Shows which permissions your token has, and if DMs go through your Page |
| `cd autodm && python3 autodm.py preview` | Shows recent comments and why each would or wouldn't get a DM |
| `cd autodm && python3 autodm.py limit` | Shows what your real hourly DM limit looks like |
| `cd autodm && python3 autodm.py setup && sudo systemctl restart autodm` | Switches to a new token |

### Answer older comments

To DM people who commented in the 7 days before setup, run this in Cloud Shell:

```
gcloud compute ssh autodm --zone=us-central1-a --command="cd autodm && python3 autodm.py catch-up" -- -t
```

It lists who they are and lets you leave people out, like anyone you already sent the link to.
Nobody gets a DM until you type yes.

### Run it on your own computer instead

You need Python 3.9 or later. Download your copy, then run `python3 autodm.py setup`,
`python3 autodm.py test`, and `python3 autodm.py run`. It only works while your computer is awake.
Don't run it there and on the server at the same time, or people could get two DMs.

## Fixing problems

| What you see | What to do |
| --- | --- |
| `App is missing the instagram_manage_messages permission` (#10) | Run `check`. If all say yes, publish the app, make a new token, then wait 30 to 60 minutes and retry |
| `account owner has disabled access to Instagram Direct Messaging` (#200) | Turn **Allow access to messages** off and back on (**Settings > Redo setup**, step 2). Linking a Facebook Page can cause this |
| `No linked Facebook Page found` | Link the Page to Instagram, assign it to your system user, then make a new token with all seven permissions (**Settings > Redo setup**, steps 2 to 5) |
| `Access token is invalid or expired` | Copy the whole token again. The app secret and app ID won't work |
| `We limit how often you can post, comment or do other things` (368) | Meta's spam block. Leave autodm running and wait. See [How many DMs you can send](#how-many-dms-you-can-send) |
| `Service temporarily unavailable` (2/1545133) | Instagram refused a DM to that one person. autodm tries once more a day later |
| `invalid for a private reply` (100/2534025) | The comment was deleted, is over 7 days old, or was on a Live that ended. autodm skips it |
| `A DM failed, trying again` (2 or 1) | Meta had a problem. autodm tries again with the same words, waiting longer each time, up to 20 tries |
| Names show as "someone" | Same fixes as #10. Don't use `run` until names appear, or people may get two DMs |
| Your comment isn't in `preview` | Check that it isn't hidden on the post. It must be newer than `setup` |
| The comment count is higher than what you see, or some people never get a DM | Instagram may be hiding their comments. See [When Instagram hides comments](#when-instagram-hides-comments) |
| People get two DMs | Two copies are running. Stop the one on your computer |
| The script says the repo is private | Make it public in your GitHub repo's settings, then run the command again |
| The dashboard won't save | Edit your GitHub token: pick this repo, and set **Contents** to **Read and write** |
| The server didn't pick up a change | Wait a few minutes. It retries GitHub every minute, then uses it at the next check |
| "this person already got the DM" | Test with another account. Each person only gets it once |
| **Publish** is greyed out or the privacy link is invalid | The privacy page must be public. Open it in a private window to check |
| "Users that haven't registered their developer accounts" | Close it. You don't need to add anyone under App roles |
| `Found 2 matching comments` when using `send` | Use more of the comment's text, including emoji |

## How many DMs you can send

**Link a Facebook Page, or you'll get about 30 an hour.** Meta counts your DMs differently
depending on how they're sent:

| How autodm sends | Meta's limit |
| --- | --- |
| Through your linked Facebook Page | 750 an hour at most, according to Meta's docs (December 2026) |
| Without a Page | About 30 an hour on the original account |

autodm uses your Page by itself when there is one. Run `python3 autodm.py check` to see which way
your DMs go. If Meta won't allow the Page, autodm switches to the slower way and tries the Page
again an hour later, so people still get their DM.

You don't need to change any settings for this:

- autodm pauses DMs when Meta says 90% of the limit is used, and continues as it frees up.
- Replies under your own comments count too, so people can reply to your pinned comment with the keyword.
- If Meta says it's too many, everything stops and waits. autodm lowers its own limit, then slowly
  works back up. Restarting doesn't cut the wait short.
- Everyone stays on the waiting list, oldest first, for up to 7 days.

**autodm stops at 200 an hour by itself**, with 18 to 22 seconds between DMs. You can raise
`max_dms_per_hour` in `config.json`, but start low with a new app or Page.

**750 is not a promise.** Meta also blocks accounts for a while when their activity looks like spam,
and doesn't say how much is too much. The original account was blocked (error 368) after about 35 DMs
and 35 public replies in an hour. Its app and its Page were both new. If that happens:

- autodm stops sending for 12 hours (`hours_after_block` in `config.json`), then tries one DM. Use two
  numbers, like `[1, 6]`, to try once after 1 hour and wait 6 hours each time after that. It does the same when Meta blocks links from
  your account (error 508) or restricts your Page. If it's still blocked, it waits that long again.
- After that it sends up to 10 an hour for the first 24 hours and 50 an hour until 48 hours, spread
  over each hour, then goes back to `max_dms_per_hour`. Change the steps with `slow_after_block`,
  like `[[24, 10], [48, 50]]`. Public replies stay off until then.
- Nobody is dropped from the waiting list unless Meta's 7 days run out.
- Don't restart autodm to try sooner. It remembers the block, and more tries could make it longer.

Expecting a big post? Put the link in your bio or a pinned comment too, so people don't
have to wait for the DM.

Checking comments has a separate limit. At 70% of it, autodm checks every 5 minutes and
skips public replies, and at 90% it waits 15 minutes.

## More details

- Meta allows one DM per comment, within 7 days of it.
- Each person gets one DM per post, however many times they comment, and never gets the
  same message twice. Repeat comments are skipped without using up your rate limit.
- People who don't follow you get the DM in their **Message Requests**.
- Only comments made after `setup` are answered. Use `send` for one older comment, or the
  [catch-up](#answer-older-comments) for all of them.
- If autodm was off, it catches up on comments from the last 7 days.
- Don't run two copies at the same time.
- Nothing alerts you if autodm stops working, so check the log now and then.
- Everyone who comments goes on a waiting list, oldest first, and stays there until they
  get the DM or Meta's 7 days run out. Failed DMs are retried, waiting longer each time.
  Twice a day autodm rereads the last week of comments to catch any it missed.
- If your token leaks, click **Revoke tokens** on the System users page, make a new one,
  and run `setup` again.
- `token.txt` and `history.db` are kept out of Git. Never upload them.

Not affiliated with Meta or Instagram. Released under the [MIT License](LICENSE).
The dashboard's font, Inter, is under the [SIL Open Font License](public/fonts/OFL.txt).
