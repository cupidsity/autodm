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

### 3. Create the app

1. Go to **developers.facebook.com/apps** and register as a developer.
2. Click **Create App** and choose **Manage messaging & content on Instagram**.
3. Connect it to your business portfolio.
4. Open **Use cases > Customize > Permissions and features** and make sure these are added:
   - `instagram_basic`
   - `instagram_manage_comments`
   - `instagram_manage_messages`

You may see guides that use "API setup with Instagram login". New apps may not have
that option, and you don't need it.

### 4. Create a system user

1. At **business.facebook.com > Settings > System users**, add one with admin access.
2. Assign it your **app** with full access.
3. Assign it your **Instagram account**, and turn on content, comments and messages.

### 5. Publish the app

1. Edit `PRIVACY.md`: replace **@cupidbity** with your account, and update the date.
   Push it to your fork, and make sure the page opens in a private browser window.
2. In your app, open **App settings > Basic** and paste that page's link into
   **Privacy Policy URL**. Add an icon and category if it asks (`icon.png` is 1024 x 1024).
3. Open **Publish** and click **Publish**.

### 6. Get your token

Do this **after** publishing. On the **System users** page, click **Generate token**,
choose your app, set it to never expire, and tick the three permissions from step 3.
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
  "max_dms_per_hour": 750,
  "seconds_between_dms": 2
}
```

- **`post`** limits a rule to one post. Use the full link with `/p/` or `/reel/` in it,
  not a `/share/` link. Leave it out to cover all your recent posts.
- **Several posts** can use the same keyword. Add one rule per post.
- **Public replies** like "sent! ♡" are the same for every post. Change the list called
  `PUBLIC_REPLIES` at the top of `autodm.py`, or empty it to turn them off.
- **`check_every_seconds`** is how often it looks for comments. Checking less often leaves
  more room for other requests. With more than 5 posts it checks every 5 minutes.
- Keywords ignore capitals and only match whole words: "LINK pls" works, "linked" doesn't.

## Part 4: Test it

```
python3 autodm.py setup      # paste your token (it stays hidden)
python3 autodm.py check      # all three permissions should say yes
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

| Command | What it does |
| --- | --- |
| `setup` | Saves your token and checks the connection |
| `check` | Shows which permissions your token has |
| `preview` | Shows recent comments and why each would or wouldn't get a DM |
| `test` | Sends one real DM and public reply |
| `send "text"` | Answers the one recent comment containing that text, after you confirm |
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

6. On the server, install and start autodm:

```
sudo apt-get update && sudo apt-get install -y git python3
git clone https://github.com/YOUR-USERNAME/autodm.git
cd autodm
bash cloud-setup.sh
```

Paste your token **once** when it asks, then press Enter. Nothing shows as you paste. If
you paste again after it finishes, your token ends up on screen.

7. When it says **autodm is set up**, stop the copy on your own computer with Ctrl+C.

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
and your server picks that up. It never sees your Instagram token.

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

4. Click **Deploy**, open the site and log in.

If you change a variable later, redeploy for it to take effect. Changing the password logs
everyone out.

- Adding a post also answers people who already commented your keyword in the last 7 days,
  as long as it was after you ran `setup`.
- After using the dashboard, run `git pull` on your computer before editing files there.
- If your repo is public, your posts, keywords and DM text are public too.

## Fixing problems

| What you see | What to do |
| --- | --- |
| `App is missing the instagram_manage_messages permission` (#10) | Run `check`. If all say yes, publish the app, make a new token, then wait 30 to 60 minutes and retry |
| `account owner has disabled access to Instagram Direct Messaging` (#200) | Turn on **Allow access to messages** (Part 2, step 1) |
| `Access token is invalid or expired` | Copy the whole token again. The app secret and app ID won't work |
| Names show as "someone" | Same fixes as #10. Don't use `run` until names appear, or people may get two DMs |
| Your comment isn't in `preview` | Check that it isn't hidden on the post. It must be newer than `setup` |
| "this person already got the DM" | Test with another account. Each person only gets it once |
| **Publish** is greyed out or the privacy link is invalid | The privacy page must be public. Open it in a private window to check |
| "Users that haven't registered their developer accounts" | Close it. You don't need to add anyone under App roles |
| `Found 2 matching comments` when using `send` | Use more of the comment's text, including emoji |

## Good to know

- Meta allows one DM per comment, within 7 days of it.
- Each person gets one DM per post, however many times they comment, and never gets the
  same message twice. Repeat comments are skipped without using up your rate limit.
- People who don't follow you get the DM in their **Message Requests**.
- Only comments made after `setup` are answered. Use `send` for one older comment. For all
  of them from the last 7 days, add `"catch_up": "count"` to `config.json` to see who they
  are in the log, then change it to `"send"`. Add `"catch_up_replies": false` to leave out
  the public replies.
- If autodm was off, it catches up on comments from the last 7 days.
- Don't run two copies at the same time.
- Everyone who comments goes on a waiting list, oldest first, and stays there until they
  get the DM or Meta's 7 days run out. Failed DMs are retried, waiting longer each time.
  Twice a day autodm rereads the last week of comments to catch any it missed.
- Meta's docs say 750 of these DMs an hour (December 2026), but Meta also counted them
  toward the app's general limit, which starts at 200 an hour. autodm reads the real
  figure and waits at 90%. It never sends more than 750 an hour, even if
  `max_dms_per_hour` is set higher. If Instagram ever says
  that's too many, autodm waits, lowers its own limit, and slowly works back up.
- To see what your real limit looks like, run `python3 autodm.py limit` after a busy post.
  It compares how many DMs went out in an hour with the usage Meta reported.
- Meta also limits how often your app can check comments.
  At 70% of that limit it checks every 5 minutes and skips public replies, and at 90% it
  waits 15 minutes.
- If your token leaks, click **Revoke tokens** on the System users page, make a new one,
  and run `setup` again.
- `token.txt` and `history.db` are kept out of Git. Never upload them.

Not affiliated with Meta or Instagram. Released under the [MIT License](LICENSE), except
the pixel cat and the rainyhearts font in `web/public`, which belong to their creators.
