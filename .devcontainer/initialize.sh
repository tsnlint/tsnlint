#!/bin/sh
# Runs on this machine before the container starts (devcontainer.json's initializeCommand): fetches
# the newest image under its tag (:latest), so a rebuild starts from it, signing Docker in to ghcr.io
# with the GitHub CLI's login where the private image cannot be read yet. Where it cannot fetch, as
# offline, the image already here is used; with none here, it says what to run. Copied from
# github.com/donverduyn/devcontainer's template/.
image=$(sed -n 's/^ *"image": *"\([^"]*\)".*/\1/p' "$(dirname "$0")/devcontainer.json")

fetch() {
  docker pull --quiet "$image" >/dev/null 2>&1
}

if ! docker info >/dev/null 2>&1; then
  echo "Docker is not running: start it, then open the container again." >&2
  exit 1
fi

fetch && exit 0
gh auth token 2>/dev/null | docker login ghcr.io -u donverduyn --password-stdin >/dev/null 2>&1
fetch && exit 0

if docker image inspect "$image" >/dev/null 2>&1; then
  echo "initialize: could not fetch the newest $image (offline?): using the one on this machine" >&2
  exit 0
fi

if ! command -v gh >/dev/null 2>&1; then
  step="Install the GitHub CLI (https://cli.github.com), then run:
    gh auth login -h github.com -s read:packages"
elif ! gh auth token >/dev/null 2>&1; then
  step="Run this in a terminal on this machine:
    gh auth login -h github.com -s read:packages"
else
  step="Run this in a terminal on this machine, and approve it in the browser:
    gh auth refresh -h github.com -s read:packages"
fi
cat >&2 <<MESSAGE

  ------------------------------------------------------------------------
  This project's dev container uses a private image this machine cannot
  read yet: $image

  $step

  Then open the container again. Needed once per machine. (If that is done
  already: check the internet connection, and that this version exists.)
  ------------------------------------------------------------------------

MESSAGE
exit 1
