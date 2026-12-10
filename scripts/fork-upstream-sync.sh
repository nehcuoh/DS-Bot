#!/usr/bin/env bash
set -euo pipefail

# Failed branches are left untouched; an independent successful line can still advance.
git config user.name nehcuoh
git config user.email 6687068+nehcuoh@users.noreply.github.com
if ! git remote get-url upstream >/dev/null 2>&1; then
  git remote add upstream https://github.com/Fei-Craft/DS-Bot.git
fi
git fetch --no-tags upstream '+refs/heads/dev:refs/remotes/upstream/dev' '+refs/heads/main:refs/remotes/upstream/main'
git fetch --no-tags origin '+refs/heads/dev:refs/remotes/origin/dev' '+refs/heads/main:refs/remotes/origin/main'
failed=0
summary="${GITHUB_STEP_SUMMARY:-/dev/stdout}"
for branch in dev main; do
  git checkout -B "sync-$branch" "origin/$branch"
  if git merge-base --is-ancestor "upstream/$branch" HEAD; then
    printf '### %s\nAlready synchronized.\n' "$branch" >> "$summary"
    continue
  fi
  if ! git merge --no-edit "upstream/$branch"; then
    conflicts=$(git diff --name-only --diff-filter=U)
    printf '### %s — merge failed\n```text\n%s\n```\nResolve locally and push normally; no automatic conflict resolution was attempted.\n' "$branch" "${conflicts:-No unmerged files; inspect the merge error.}" >> "$summary"
    if git rev-parse -q --verify MERGE_HEAD >/dev/null; then git merge --abort; fi
    failed=1
    continue
  fi
  # Rebuild generated client outputs even if Git reported no textual conflict.
  if ! (npm ci --prefix ds-bot --no-fund --no-audit && npm ci --prefix link --no-fund --no-audit && npm run build --prefix ds-bot && (cd ds-bot && node scripts/build-client.mjs --check) && git diff --check); then
    printf '### %s — build/check failed\nNothing pushed for this branch.\n' "$branch" >> "$summary"
    git restore --worktree --staged -- .
    failed=1
    continue
  fi
  git add ds-bot/client.js ds-bot/link.js ds-bot/src/shared/release-notes-generated.js
  if ! git diff --cached --quiet; then git commit -m 'Rebuild generated client after upstream synchronization'; fi
  if ! git push origin "HEAD:refs/heads/$branch"; then
    printf '### %s — normal push failed\nNo force-push attempted.\n' "$branch" >> "$summary"
    failed=1
    continue
  fi
  printf '### %s\nSynchronized at `%s`.\n' "$branch" "$(git rev-parse HEAD)" >> "$summary"
done
exit "$failed"
