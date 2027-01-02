# autodm ♡

Comment "link" on an Instagram post, get a DM with the link. autodm does this for your
own account using Meta's official Instagram API. It also replies under the comment
with something like "sent! ♡".

- Free, with no monthly subscription
- One Python file, nothing to install besides Python 3.9+
- Runs on your computer, or on a free Google Cloud server so it's always on
- Didn't need App Review or Business Verification on the account it was built for
  (December 2026). Meta's docs aren't consistent about this, so yours could differ.

Expect setup to take an hour or so, mostly clicking through Meta's settings.

## What you need

- A public Instagram **Business or Creator** account
- A Facebook account
- Python 3.9 or later (check with `python3 --version`)
- A GitHub account

## Part 1: Get the code

1. **Fork** this repo so you have your own copy of the settings.
2. Download your fork:

```
git clone https://github.com/YOUR-USERNAME/autodm.git
cd autodm
```

## Part 2: Set up Meta

Two sites look almost the same. Check the address bar:

- **business.facebook.com** is for your accounts and system user
- **developers.facebook.com** is for your app

### 1. Allow message access in Instagram

In the Instagram app, go to **Settings > Messages and story replies**. Find
**Connected tools** (it may be inside **Message controls** or **Message requests**) and
turn on **Allow access to messages**. If you can't find it, finish step 2 and look again.

### 2. Connect Instagram to a business portfolio

At **business.facebook.com > Settings**, create a portfolio if you don't have one. Open
**Instagram profiles**, click **Add**, and log in to your Instagram account.

### 3. Link a Facebook Page

Without a Page, Meta only allows about 30 DMs an hour. With one the limit is 750, though it's best to
start slowly. The Page can be empty, and nobody has to follow it.

1. [Create a Facebook Page](https://www.facebook.com/pages/create) if you don't have one.
2. In **business.facebook.com > Settings > Pages**, click **Add** and add it to the same portfolio.
3. Open the Page there and connect your Instagram account to it.
4. Check **Allow access to messages** in the Instagram app again. Linking a Page can block DMs
   until you turn that setting off and back on.

### 4. Create the app

1. Go to **developers.facebook.com/apps** and register as a developer.
2. Click **Create App** and choose **Manage messaging & content on Instagram**.
3. Connect it to your business portfolio.
4. Open **Use cases > Customize > Permissions and features** and make sure these are added:
   - `instagram_basic`
   - `instagram_manage_comments`
   - `instagram_manage_messages`
5. Go back to **Use cases**, click **Add use cases**, and add **Engage with customers on
   Messenger from Meta**. Customize it and make sure these are added:
   - `pages_messaging`
   - `pages_show_list`
   - `pages_read_engagement`
   - `business_management`

If a window says a permission affects other use cases, click **Add** there too, or it won't save.

You may see guides that use "API setup with Instagram login". New apps may not have
that option, and you don't need it.

### 5. Create a system user

1. At **business.facebook.com > Settings > System users**, add one with admin access.
2. Assign it your **app** with full access.
3. Assign it your **Instagram account**, and turn on content, comments and messages.
4. Assign it your **Facebook Page**. If the Page's switches are greyed out, leave them. It gets its
   access from your Instagram account.

### 6. Publish the app

1. Edit `PRIVACY.md`: replace **@cupidbity** with your account, and update the date.
   Push it to your fork, and make sure the page opens in a private browser window.
2. In your app, open **App settings > Basic** and paste that page's link into
   **Privacy Policy URL**. Add an icon and category if it asks (`icon.png` is 1024 x 1024).
3. Open **Publish** and click **Publish**.

### 7. Get your token

Do this **after** publishing. On the **System users** page, click **Generate token**,
choose your app, set it to never expire, and tick all seven permissions from step 4.
Copy the token. It starts with `EAA`.

The app's own **API setup** page may also offer a token under **Generate access tokens**.
Either kind can be used here.

**Treat the token like a password.** Anyone who has it can read and send your DMs.

## Part 3: Choose your keyword and message

Edit `config.json` and replace the example with your own:

```json
{
  "rules": [
    {
      "keywords": ["link"],
      "message": "here you go! ♡\n\nhttps://example.com",
      "post": "https://www.instagram.com/p/ABC123/"
    }
  ],
  "recent_posts": 10,
  "check_every_seconds": 180,
  "max_dms_per_hour": 200,
  "seconds_between_dms": [18, 22]
}
```

- **`post`** limits a rule to one post. Use the full link with `/p/` or `/reel/` in it,
  not a `/share/` link. Leave it out to cover all your recent posts.
- **Several posts** can use the same keyword. Add one rule per post.
- **Public replies** are posted under a comment 5 to 30 minutes after that person's DM is sent. Change
  the list in your dashboard under **Settings**, or edit `public_replies` in `config.json`.
  Remove them all to only send DMs.
- **`check_every_seconds`** is how often it looks for comments. Checking less often leaves
  more room for other requests. With more than 5 posts it checks every 5 minutes.
- Replies under your own comments count too, so people can reply to your pinned comment with the keyword.
- **`max_dms_per_hour`** is the most autodm will send. It starts at 200. autodm
  never goes over 675, which is 90% of Meta's 750. Your real limit may be lower, and autodm
  slows down by itself when you get close to it. See
  [How many DMs you can send](#how-many-dms-you-can-send).
- **`dm_greetings`** is a list of first lines. Each DM starts with the next one, then your message.
  Change the list in your dashboard under **Settings**. Leave it empty to send only the message.
- **`{name}`** becomes the person's username and **`{keyword}`** becomes the word they commented, in
  greetings and messages.
- **`reply_to_one_in`** posts a public reply for about one person in that many. 1 replies to everyone,
  and 0 turns them off.
- **`start_sending_at`** holds everything until then, once, like `"2027-01-31T10:00:00-05:00"`. The end
  is your time zone.
- **`quiet_hours`** with **`time_zone`** sends nothing during those hours, like `[1, 6]` and
  `"America/New_York"` for 1 to 6 AM. Everyone waits until after.
- Keywords ignore capitals and only match whole words: "LINK pls" works, "linked" doesn't.
- **`link_button`** puts the DM's link on a button instead of in the text, like `"open the link"`
  (20 letters at most). Put it in one rule to try it on one post, or next to `rules` for every post.
  The DM needs exactly one link that starts with https. If Instagram won't send the button, autodm
  sends plain text instead, tells you on Discord, and tries the button again a week later.

## Part 4: Test it

```
python3 autodm.py setup      # paste your token (it stays hidden)
python3 autodm.py check      # every permission should say yes
python3 autodm.py preview    # shows who would get a DM, sends nothing
```

Comment your keyword from a **different** account, wait a minute, then send one real DM:

```
python3 autodm.py test
```

If it arrives, turn it on:

```
python3 autodm.py run
```

Just published or made a new token? DMs may fail for a while. On the original setup they
failed with error #10, then worked about half an hour later with the same token.

### Answer people who commented before setup (optional)

autodm only answers comments made after `setup`. To also DM people who commented your keyword in
the last 7 days, run `python3 autodm.py catch-up`. It lists who they are, lets you leave people
out, and sends nothing until you type yes. If autodm is on your server, run it there:

```
gcloud compute ssh autodm --zone=us-central1-a --command="cd autodm && python3 autodm.py catch-up" -- -t
```

| Command | What it does |
| --- | --- |
| `setup` | Saves your token and checks the connection |
| `check` | Shows which permissions your token has |
| `preview` | Shows recent comments and why each would or wouldn't get a DM |
| `test` | Sends one real DM and public reply |
| `send "text"` | Answers the one recent comment containing that text, after you confirm |
| `catch-up` | DMs people who commented in the 7 days before setup |
| `limit` | Shows what your real hourly DM limit looks like so far |
| `dashboard` | Shows how autodm is doing on your dashboard, which has the full command |
| `alerts` | Sends you a Discord message when something stops working |
| `run` | Keeps running until you press Ctrl+C |

## Part 5: Keep it running for free (optional)

`run` only works while your computer is awake. To keep it on all the time, use Google
Cloud's free server. You need a billing account with a card.

1. Push your `config.json` to your fork.
2. At **console.cloud.google.com**, create a project and turn on **Compute Engine**.
3. Under **Billing > Budgets**, set a $1 alert. It emails you but doesn't stop charges.
4. Open **Cloud Shell** (the `>_` icon) and create the server. These sizes match the free tier:

```
gcloud compute instances create autodm --zone=us-central1-a --machine-type=e2-micro \
  --image-family=debian-12 --image-project=debian-cloud \
  --boot-disk-size=10GB --boot-disk-type=pd-standard \
  --no-service-account --no-scopes
```

5. Connect to it:

```
gcloud compute ssh autodm --zone=us-central1-a
```

6. **If autodm is running on your own computer, stop it now with Ctrl+C.** Two copies keep
   separate histories, so people could get two DMs. The server also won't know who your
   computer already DMed, so they could get one more if they comment again.
7. On the server, install and start autodm:

```
sudo apt-get update && sudo apt-get install -y git python3
git clone https://github.com/YOUR-USERNAME/autodm.git
cd autodm
bash cloud-setup.sh
```

Paste your token **once** when it asks, then press Enter. Nothing shows as you paste. If
you paste again after it finishes, your token ends up on screen.

8. When it says **autodm is set up**, you can close Cloud Shell and turn off your computer.
   From now on, don't use `run` on your own computer.

**To change posts or messages,** push your new `config.json`, or use the dashboard in
Part 6. The server checks GitHub every minute and picks up changes by itself.

**Updates to `autodm.py`** are picked up by themselves too. If `cloud-setup.sh` changes,
run this in Cloud Shell:

```
gcloud compute ssh autodm --zone=us-central1-a --command="cd autodm && git pull && bash cloud-setup.sh"
```

**To see what it's doing,** connect to the server and run `sudo journalctl -u autodm -f`.

**What could cost money:** a second or bigger server, a region other than `us-west1`,
`us-central1` or `us-east1`, more than 30 GB of disk, or sending more than 1 GB a month.
Reports differ on whether the server's IP address is free, so check your bill after a few
days. Deleting the server stops its charges.

## Part 6: Manage posts from a website (optional)

The `web` folder is a small dashboard with a password login. You can add, edit, pause and
delete posts from your phone or computer. It saves to `config.json` in your GitHub repo,
and your server picks that up. It only gets your Instagram token if you turn on the Comments tab.

1. **Make a GitHub token for it.** On GitHub, go to **Settings > Developer settings >
   Personal access tokens > Fine-grained tokens** and click **Generate new token**.
   - Repository access: **Only select repositories**, then your autodm repo
   - Permissions: **Contents**, set to **Read and write**
   - Pick an expiration date and note it down. You'll need a new token after that.
2. **Import the repo on Vercel.** Click **Add New > Project** and choose autodm. Set
   **Root Directory** to `web` and leave the framework as **Other**.
3. **Add these environment variables** before you deploy:

| Name | Value |
| --- | --- |
| `DASHBOARD_PASSWORD` | A password you don't use anywhere else, 12 characters or more |
| `GITHUB_TOKEN` | The token from step 1 |
| `GITHUB_REPO` | `YOUR-USERNAME/autodm` |
| `INSTAGRAM_TOKEN` | Optional, for the Comments tab: the same system user token as `token.txt` |

4. Click **Deploy**, open the site and log in.

5. **Pick a simpler address** if you like. In the project, open **Settings > Domains**, click
   **Add Existing**, and type a name like `my-autodm.vercel.app`. It's free if nobody has
   taken it, and the old address keeps working.

Only if you show the dashboard inside an admin page of your own: set `DOOR_KEY` to a long
random text, and have your server send the same text as the `X-Door-Key` header. The
dashboard's own address then stops working, so nobody can go around your login.

If you change a variable later, redeploy for it to take effect. Changing the password logs
everyone out.

- Adding a post also answers people who already commented your keyword in the last 7 days,
  as long as it was after you ran `setup`.
- Changing keywords does too, so people who commented the new keyword before you added it
  still get their DM. So does turning a paused post back on.
- After using the dashboard, run `git pull` on your computer before editing files there.
- If your repo is public, your posts, keywords and DM text are public too.
- **Comments** (the speech bubble at the top) lists your 25 latest posts and their comments. You
  can add a comment, reply, hide or unhide one, or delete one, and it changes in Instagram right
  away. Instagram doesn't let apps change a comment's words, so there's no edit. The token stays
  on Vercel and never reaches the browser.
- Not ready to publish? **Save draft** keeps a post in that browser only. It isn't live, isn't
  on GitHub, and won't show up on your other devices.

## Fixing problems

| What you see | What to do |
| --- | --- |
| `App is missing the instagram_manage_messages permission` (#10) | Run `check`. If all say yes, publish the app, make a new token, then wait 30 to 60 minutes and retry |
| `account owner has disabled access to Instagram Direct Messaging` (#200) | Turn **Allow access to messages** off and back on (Part 2, step 1). Linking a Facebook Page can cause this |
| `No linked Facebook Page found` | Link the Page to Instagram, assign it to your system user, then make a new token with all seven permissions (Part 2, steps 3 to 7) |
| `Access token is invalid or expired` | Copy the whole token again. The app secret and app ID won't work |
| `We limit how often you can post, comment or do other things` (368) | Meta's spam block. Leave autodm running and wait. See [How many DMs you can send](#how-many-dms-you-can-send) |
| `Service temporarily unavailable` (2/1545133) | Instagram refused a DM to that one person. autodm tries once more a day later |
| `invalid for a private reply` (100/2534025) | The comment was deleted, is over 7 days old, or was on a Live that ended. autodm skips it |
| `A DM failed, trying again` (2 or 1) | Meta had a problem. autodm tries again with the same words, waiting longer each time, up to 20 tries |
| Names show as "someone" | Same fixes as #10. Don't use `run` until names appear, or people may get two DMs |
| Your comment isn't in `preview` | Check that it isn't hidden on the post. It must be newer than `setup` |
| Some people never get a DM | Instagram may be hiding their comments. See [When Instagram hides comments](#when-instagram-hides-comments) |
| People get two DMs | Two copies are running. Stop the one on your computer |
| The server didn't pick up a change | Wait a few minutes. It retries GitHub every minute, then uses it at the next check |
| "this person already got the DM" | Test with another account. Each person only gets it once |
| **Publish** is greyed out or the privacy link is invalid | The privacy page must be public. Open it in a private window to check |
| "Users that haven't registered their developer accounts" | Close it. You don't need to add anyone under App roles |
| `Found 2 matching comments` when using `send` | Use more of the comment's text, including emoji |

## Get alerts on Discord (optional)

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

### See how it's doing on your dashboard

**All posts** shows whether autodm is running, how many people are waiting, and how many DMs went out.
The server command in the dashboard's setup connects it (**Settings > Redo setup**). If your server was set up another way,
the dashboard shows a command to run once. If your server stops answering, it says so after 15 minutes.

### Check on it with /status

Type `/status` in your Discord server to see how many DMs are waiting, when they should all be sent,
how many went out, and whether autodm is running. Only you can use it. The answer stays in the channel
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

## When Instagram hides comments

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

## Good to know

- Meta allows one DM per comment, within 7 days of it.
- Each person gets one DM per post, however many times they comment, and never gets the
  same message twice. Repeat comments are skipped without using up your rate limit.
- People who don't follow you get the DM in their **Message Requests**.
- Only comments made after `setup` are answered. Use `send` for one older comment, or the
  `catch-up` command in Part 4 for all of them.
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
