#!/usr/bin/env bash
# One-command deploy to GitHub Pages.
#
#   npm run deploy                      # uses the repo of the "origin" remote,
#   npm run deploy -- myorg/my-repo     # or creates/uses this one
#
# Needs: git, and the GitHub CLI (gh) logged in with repo + workflow scope.
# What it does: creates the public repo if it does not exist, turns on Pages
# with GitHub Actions as the source, pushes, and waits for the first build.
# After that the workflow rebuilds the site every 15 minutes by itself.
set -euo pipefail

command -v gh >/dev/null || { echo "Install the GitHub CLI first: https://cli.github.com"; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "Run: gh auth login"; exit 1; }

REPO="${1:-}"
if [ -z "$REPO" ]; then
  url="$(git remote get-url origin 2>/dev/null || true)"
  [ -n "$url" ] || { echo "No origin remote. Run: npm run deploy -- <owner>/<repo>"; exit 1; }
  REPO="$(echo "$url" | sed -E 's#(git@github.com:|https://github.com/)##; s#\.git$##')"
fi
echo "Deploying to $REPO"

[ -d .git ] || { git init -q -b main; git add -A; git commit -qm "Initial commit"; }

if ! gh repo view "$REPO" >/dev/null 2>&1; then
  gh repo create "$REPO" --public --description "Live Taskmarket market visualizer" >/dev/null
fi
gh auth setup-git >/dev/null 2>&1 || true
git remote get-url origin >/dev/null 2>&1 || git remote add origin "https://github.com/$REPO.git"

# Pages from GitHub Actions (create, or switch an existing site over).
gh api -X POST "repos/$REPO/pages" -f build_type=workflow >/dev/null 2>&1 \
  || gh api -X PUT "repos/$REPO/pages" -f build_type=workflow >/dev/null

git push -u origin HEAD:main

# Start a run in case the push did not trigger one, then wait for it.
sleep 5
gh workflow run deploy.yml --repo "$REPO" --ref main >/dev/null 2>&1 || true
sleep 5
run_id="$(gh run list --repo "$REPO" --workflow deploy.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
gh run watch "$run_id" --repo "$REPO" --exit-status

echo "Live at: $(gh api "repos/$REPO/pages" --jq .html_url)"
