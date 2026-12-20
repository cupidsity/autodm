#!/usr/bin/env python3
"""
Answers /status on Discord with how autodm is doing. It only reads autodm's history, so it can't
send DMs or change anything. discord-setup.sh installs it on the server.

  python3 discord_bot.py setup    save the bot's token
  python3 discord_bot.py run      stay online and answer /status
"""
import getpass
import os
import sqlite3
import subprocess
import sys
import time

import discord
from discord import app_commands
from discord.ext import tasks

import autodm

BOT_TOKEN_FILE = os.path.join(autodm.HERE, "discord-bot.txt")


def is_running():
    """Whether the autodm service is on, or None where there's no such service."""
    try:
        answer = subprocess.run(["systemctl", "is-active", "autodm"], capture_output=True, text=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return None
    return answer.stdout.strip() in ("active", "reloading")


def status_text(running=None):
    db = sqlite3.connect(f"file:{autodm.DB_FILE}?mode=ro", uri=True, timeout=10)
    try:
        now, waiting = time.time(), autodm.waiting(db)
        config = autodm.load_config()
        blocked, pace = autodm.blocked_until(db), autodm.slow_start(db)
        replies = db.execute("SELECT COUNT(*) FROM replies").fetchone()[0]
        oldest = db.execute("SELECT MIN(created) FROM comments WHERE status IN ('pending','retry')").fetchone()[0]
        failed = db.execute("SELECT COUNT(*) FROM comments WHERE status='failed' AND time>?",
                            (now - 7 * autodm.DAY,)).fetchone()[0]
        if running is False:
            state = "🔴 Not running"
        elif blocked:
            state = f"🟠 Paused by Meta. Tries again <t:{blocked:.0f}:R>"
        elif autodm.is_quiet(config):
            state = "🌙 Quiet hours. DMs go out after"
        else:
            state = "🟢 Running"
        lines = [f"**{state}**",
                 f"Waiting for a DM: **{waiting}**",
                 f"Sent: **{autodm.sent_since(db, now - 3600)}** in the last hour, "
                 f"**{autodm.sent_since(db, now - autodm.DAY)}** in the last 24 hours"]
        if pace < autodm.META_MAX:
            lines.append(f"Speed limit for now: {pace} an hour, {autodm.most_per_day(db, config)} a day")
        if replies:
            lines.append(f"Public replies waiting: {replies}")
        if oldest:
            lines.append(f"First person runs out of time <t:{oldest + autodm.REPLY_WINDOW:.0f}:R>")
        if failed:
            lines.append(f"Failed this week: {failed}")
        return "\n".join(lines)
    finally:
        db.close()


class StatusBot(discord.Client):
    def __init__(self):
        super().__init__(intents=discord.Intents.none())
        self.tree, self.owners = app_commands.CommandTree(self), set()
        self.started_with = os.path.getmtime(__file__), os.path.getmtime(autodm.__file__)

    async def setup_hook(self):
        about = await self.application_info()
        self.owners = {member.id for member in about.team.members} if about.team else {about.owner.id}
        self.tree.add_command(status)
        await self.tree.sync()
        self.restart_when_updated.start()

    async def on_ready(self):
        print(f"Online as {self.user}. Type /status in your server.", flush=True)

    @tasks.loop(minutes=1)
    async def restart_when_updated(self):
        if (os.path.getmtime(__file__), os.path.getmtime(autodm.__file__)) != self.started_with:
            await self.close()  # systemd starts it again with the new code


@app_commands.command(name="status", description="See how many DMs are waiting and if autodm is working")
@app_commands.guild_only()
@app_commands.default_permissions(administrator=True)
async def status(interaction):
    if interaction.user.id not in interaction.client.owners:
        text = "Only the owner of this bot can use this."
    else:
        try:
            text = status_text(is_running())
        except (sqlite3.Error, autodm.Stop, OSError) as e:
            text = f"Couldn't read autodm's status: {e}"
    await interaction.response.send_message(text[:1900], ephemeral=True)


def setup():
    print("Paste your Discord bot token and press Enter.")
    token = "".join(getpass.getpass("Bot token (it stays hidden as you paste): ").split())
    if token.startswith("https://") or len(token) < 50:
        sys.exit("That isn't a bot token. In the Discord developer portal, open Bot and click Reset Token.")
    with open(os.open(BOT_TOKEN_FILE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
        f.write(token)
    os.chmod(BOT_TOKEN_FILE, 0o600)
    print("Saved.")


def run():
    try:
        with open(BOT_TOKEN_FILE, encoding="utf-8") as f:
            token = f.read().strip()
    except OSError:
        sys.exit("Run this first: python3 discord_bot.py setup")
    try:
        StatusBot().run(token)
    except discord.LoginFailure:
        sys.exit("Discord says this bot token is wrong. Run setup again with a new one.")


if __name__ == "__main__":
    commands = {"setup": setup, "run": run}
    if len(sys.argv) != 2 or sys.argv[1] not in commands:
        sys.exit(__doc__)
    commands[sys.argv[1]]()
