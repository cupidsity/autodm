#!/usr/bin/env bash
# creates a free google cloud server and starts autodm on it. run it in cloud shell:
#   git clone https://github.com/YOUR-USERNAME/autodm.git && bash autodm/setup.sh
# it's safe to run again: it updates the server and keeps your token and history.
# the dashboard adds its address and a key to the end, so it can show how autodm is doing.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"

server=autodm
zone=${ZONE:-us-central1-a} # the free tier only covers us-west1, us-central1 and us-east1

stop() { printf '\n%s\n' "$*" >&2; exit 1; }
say() { printf '\n%s\n' "$*"; }
on_server() { gcloud compute ssh "$server" --project="$project" --zone="$zone" --quiet "$@"; }

# these go into a command on the server, so only accept what the dashboard makes
dashboard=""
if [[ ${1:-} =~ ^https://[A-Za-z0-9.-]+(/[A-Za-z0-9._/-]*)?$ && ${2:-} =~ ^[a-f0-9]{40}$ ]]; then
  dashboard="$1 $2"
fi

command -v gcloud >/dev/null || stop "Run this in Google Cloud Shell: https://shell.cloud.google.com"

repo=$(git remote get-url origin 2>/dev/null || true)
[[ $repo =~ ^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] ||
  stop "Download your own copy with git clone https://github.com/YOUR-USERNAME/autodm.git, then run this from it."
GIT_TERMINAL_PROMPT=0 git ls-remote "$repo" >/dev/null 2>&1 ||
  stop "The server can't read $repo because it's private. On GitHub, open its Settings, scroll to the bottom, and make it public. Your posts and DM text will be public too, but your Instagram token never goes there."

project=$(gcloud config get-value project 2>/dev/null || true)
if [[ -z $project || $project == "(unset)" ]]; then
  gcloud projects list --format="table(projectId,name)" || true
  read -rp "Which project ID should the server go in? " project
  [[ -n $project ]] || stop "Create a project first: https://console.cloud.google.com/projectcreate"
fi
say "Using the Google Cloud project $project"

billing=$(gcloud billing projects describe "$project" --format="value(billingEnabled)" 2>/dev/null || true)
[[ ${billing,,} == true ]] ||
  stop "Turn on billing for this project, then run this again: https://console.cloud.google.com/billing/linkedaccount?project=$project"

say "Turning on Compute Engine. This can take a minute."
gcloud services enable compute.googleapis.com --project="$project" --quiet

if gcloud compute instances describe "$server" --project="$project" --zone="$zone" >/dev/null 2>&1; then
  say "Found your server. Updating it."
  gcloud compute instances start "$server" --project="$project" --zone="$zone" --quiet >/dev/null 2>&1 || true
else
  others=$(gcloud compute instances list --project="$project" --format="value(name)" 2>/dev/null || true)
  if [[ -n $others ]]; then
    say "This project already has a server ($(tr '\n' ' ' <<<"$others")). Google only gives one free, so another one costs money."
    read -rp "Create it anyway? Type yes: " answer
    [[ $answer == yes ]] || stop "Nothing was created."
  fi
  say "Creating the server"
  gcloud compute instances create "$server" --project="$project" --zone="$zone" \
    --machine-type=e2-micro --image-family=debian-12 --image-project=debian-cloud \
    --boot-disk-size=10GB --boot-disk-type=pd-standard \
    --no-service-account --no-scopes --quiet
fi

say "Waiting for the server to answer"
for attempt in {1..20}; do
  on_server --command=true >/dev/null 2>&1 && break
  [[ $attempt == 20 ]] && stop "The server didn't answer. Wait a minute, then run this again."
  sleep 6
done

say "Installing autodm"
on_server --command="set -e
  command -v git >/dev/null && command -v python3 >/dev/null || { sudo apt-get update -qq; sudo apt-get install -yqq git python3 >/dev/null; }
  if [ -d autodm/.git ]; then git -C autodm remote set-url origin '$repo'; git -C autodm pull --ff-only --quiet; else git clone --quiet '$repo' autodm; fi"
on_server --command="bash autodm/cloud-setup.sh $dashboard" -- -t

say "Once you've typed in the code, you can close this window and turn off your computer."
echo "To watch what it's doing: gcloud compute ssh $server --zone=$zone --command='sudo journalctl -u autodm -f'"
