#!/usr/bin/env python3
"""
Answers /status on Discord with how autodm is doing, and /retest lets your own test accounts get a
DM again. It can't send DMs itself. discord-setup.sh installs it on the server.

  python3 discord_bot.py setup    save the bot's token
  python3 discord_bot.py run      stay online and answer /status
"""
import getpass
import os
import sqlite3
import subprocess
import sys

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
        status, resting = autodm.status_now(db), autodm.resting_until(db)
        done = 0 if status["state"] == "settings" else autodm.caught_up_at(db, autodm.load_config())
    finally:
        db.close()
    state = "🔴 Not running" if running is False else {
        "settings": "🔴 Stopped. There's a problem in the settings",
        "blocked": f"🟠 Paused by Meta. Tries again <t:{status['again']}:R>",
        "quiet": "🌙 Quiet hours. DMs go out after",
        "running": "🟢 Running"}[status["state"]]
    lines = [f"**{state}**",
             f"Waiting for a DM: **{status['waiting']}**"]
    if done and running is not False:
        lines.append(f"Caught up: **<t:{done}:R>**, around <t:{done}:f>, if nobody else comments")
    if resting and status["state"] == "running":
        lines.append(f"Instagram asked for a break. Carries on <t:{int(resting)}:R>")
    lines.append(f"Sent: **{status['hour']}** in the last hour, **{status['day']}** in the last 24 hours")
    if status["pace"]:
        lines.append(f"Speed limit for now: {status['pace']} an hour")
    if status["replies"]:
        lines.append(f"Public replies waiting: {status['replies']}")
    if status["deadline"]:
        lines.append(f"First person runs out of time <t:{status['deadline']}:R>")
    if status["failed"]:
        lines.append(f"Failed this week: {status['failed']}")
    return "\n".join(lines)


class StatusBot(discord.Client):
    def __init__(self):
        super().__init__(intents=discord.Intents.none())
        self.tree, self.owners = app_commands.CommandTree(self), set()
        self.started_with = os.path.getmtime(__file__), os.path.getmtime(autodm.__file__)

    async def setup_hook(self):
        about = await self.application_info()
        self.owners = {member.id for member in about.team.members} if about.team else {about.owner.id}
        self.tree.add_command(status)
        self.tree.add_command(retest)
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
    # the answer stays in the channel like a normal message. someone else only sees their own "no"
    if interaction.user.id not in interaction.client.owners:
        return await interaction.response.send_message("Only the owner of this bot can use this.", ephemeral=True)
    try:
        text = status_text(is_running())
    except (sqlite3.Error, autodm.Stop, OSError) as e:
        text = f"Couldn't read autodm's status: {e}"
    await interaction.response.send_message(text[:1900])


def retest_text(accounts):
    db = sqlite3.connect(autodm.DB_FILE, timeout=10)
    try:
        done = autodm.retest(db, accounts)
    finally:
        db.close()
    lines = [f"**@{name}**: " + ("ready to test again" if count else "no DM on record, so it can test already")
             for name, count in done.items()]
    return "\n".join(lines).replace("_", "\\_") + (
        "\n\nLeave a **new** comment with the keyword. Old comments can't get a second DM. These accounts go "
        "first in line for a day, but the hourly limit still counts.")


@app_commands.command(name="retest", description="Let your own test accounts get a DM again")
@app_commands.describe(accounts="Instagram usernames, separated by commas")
@app_commands.guild_only()
@app_commands.default_permissions(administrator=True)
async def retest(interaction, accounts: str):
    # the answer stays in the channel like a normal message. someone else only sees their own "no"
    if interaction.user.id not in interaction.client.owners:
        return await interaction.response.send_message("Only the owner of this bot can use this.", ephemeral=True)
    try:
        text = retest_text(accounts)
    except (sqlite3.Error, autodm.Stop, OSError) as e:
        text = f"That didn't work: {e}"
    await interaction.response.send_message(text[:1900])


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
