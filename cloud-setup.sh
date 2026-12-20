#!/usr/bin/env bash
# Run this on the cloud server, from inside the autodm folder:
#   bash cloud-setup.sh
# It asks for your Instagram token the first time, then keeps autodm running,
# including after reboots, and checks GitHub every minute for new settings.
# With a dashboard address and key after it, it also connects the dashboard.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

command -v python3 >/dev/null || { sudo apt-get update -q; sudo apt-get install -yq python3; }
if [ ! -s token.txt ]; then
  echo
  echo "Paste your Instagram token ONCE, then press Enter. Nothing shows while you paste."
  until python3 autodm.py setup; do
    echo
    read -rp "Press Enter to try again, or Ctrl+C to stop. "
  done
fi

sudo tee /etc/systemd/system/autodm.service >/dev/null <<UNIT
[Unit]
Description=Instagram comment to DM
Wants=network-online.target
After=network-online.target
StartLimitIntervalSec=0

[Service]
User=$(id -un)
WorkingDirectory=$PWD
ExecStart=$(command -v python3) $PWD/autodm.py run
Restart=always
RestartSec=300

[Install]
WantedBy=multi-user.target
UNIT

sudo tee /etc/systemd/system/autodm-update.service >/dev/null <<UNIT
[Unit]
Description=Get autodm settings from GitHub
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
User=$(id -un)
WorkingDirectory=$PWD
ExecStart=$(command -v git) pull --ff-only --quiet
TimeoutStartSec=50
UNIT

sudo tee /etc/systemd/system/autodm-update.timer >/dev/null <<UNIT
[Unit]
Description=Check GitHub for new autodm settings every minute

[Timer]
OnBootSec=1min
OnUnitInactiveSec=1min
AccuracySec=5s

[Install]
WantedBy=timers.target
UNIT

sudo systemctl daemon-reload
sudo systemctl enable autodm autodm-update.timer
sudo systemctl start autodm-update.service || echo "Couldn't reach GitHub yet. It will keep trying."
sudo systemctl restart autodm-update.timer
sudo systemctl restart autodm
sleep 5
sudo journalctl -u autodm -n 10 --no-pager -o cat
if ! systemctl is-active --quiet autodm; then
  echo
  echo "autodm didn't start. The lines above should say why. Fix that, then run this again."
  exit 1
fi
if [ $# -eq 2 ]; then
  echo
  python3 autodm.py dashboard "$1" "$2" ||
    echo "autodm still works. Your dashboard shows how to connect it later."
fi
# the dashboard's Set up page works out the same code, so it knows this finished
repo=$(git remote get-url origin | sed -E 's#^https://github\.com/##; s#\.git$##' | tr '[:upper:]' '[:lower:]')
code=$(printf 'autodm %s' "$repo" | sha256sum | cut -c1-6 | tr '[:lower:]' '[:upper:]')
echo
echo "autodm is running. To see what it's doing: sudo journalctl -u autodm -f"
echo
echo "    Your finish code: $code"
echo
echo "Type it into the Set up page on your dashboard."
