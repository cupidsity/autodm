# Working in this repo

Rules for people and AI tools (Claude Code, Copilot, Cursor and the rest) that change this repo.

## Where to edit

`web/` is copied both ways with `sites/autodm` in cupid-platform (github.com/cupidity-dev/cupid-platform). Make each change in one of the two places, not in both at once, or the copy stops with a conflict.

- Commits with a `Synced-From:` line were made by the copy. Never remove or rewrite that line: it stops the copy from sending the change back.
- Vercel puts main live on every push, until this site moves to Cloudflare.

## Commits

- Commit as yourself. An AI tool commits as the person using it and never adds a `Co-Authored-By` line, for a tool or a person.
- Set the author name and email on purpose in each clone. Use your GitHub noreply address if you don't want your email public.
- Either sign with a key that is on your GitHub account, or don't sign (`git config commit.gpgsign false`). GitHub shows commits signed with any other key as "Unverified".
- Write the message as one plain sentence about what changes for the person using the site, like "Fit the homepage to phone screens".
- Close an issue from the commit with `Closes #12`.
- Anything bigger than a few lines goes on a branch with a pull request, and its checks have to pass first.
- This repo is public. Nothing private goes into code, commits or issues: no deals, sponsors, deadlines, keys or personal details.

## Code

- No one-letter variable names.
- Comments are lowercase and say why, not what the next line already says. No lines made of dashes, and no `/* */` blocks unless nothing else works.
- Exact versions in package.json, no `^` or `~`. Node is `>=22.19.0 <23`. cupid-platform's `npm run contracts` checks both.
- Keep secrets out of git. `.env`, `.env.local`, `.dev.vars`, `.wrangler` and `.vercel` are ignored. Share `.env.example` instead.
