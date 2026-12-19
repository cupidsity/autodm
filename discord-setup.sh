#!/usr/bin/env bash
# Run this on the cloud server, from inside the autodm folder, to answer /status on Discord:
#   bash discord-setup.sh
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

if [ ! -x .venv/bin/pip ]; then
  python3 -c "import ensurepip, venv" 2>/dev/null || { sudo apt-get update -q; sudo apt-get install -yq python3-venv; }
  rm -rf .venv
  python3 -m venv .venv
fi
echo "Installing the Discord library. This takes about a minute."
.venv/bin/pip install -q --disable-pip-version-check "discord.py==2.7.1"
.venv/bin/python discord_bot.py setup

sudo tee /etc/systemd/system/autodm-discord.service >/dev/null <<UNIT
[Unit]
Description=Answer /status on Discord
Wants=network-online.target
After=network-online.target
StartLimitIntervalSec=0

[Service]
User=$(id -un)
WorkingDirectory=$PWD
ExecStart=$PWD/.venv/bin/python $PWD/discord_bot.py run
Restart=always
RestartSec=30
MemoryMax=200M

[Install]
WantedBy=multi-user.target
UNIT

sudo systemctl daemon-reload
sudo systemctl enable --quiet autodm-discord
sudo systemctl restart autodm-discord
sleep 8
sudo journalctl -u autodm-discord -n 4 --no-pager -o cat
