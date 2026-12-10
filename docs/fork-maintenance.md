# Personal fork maintenance

This fork is maintained independently at `nehcuoh/DS-Bot`. It imports upstream changes without submitting its customizations back to `Fei-Craft/DS-Bot`.

- `main`: upstream `main` plus fork update URLs and muted Inbox replies; stable macOS arm64 builds come from this line.
- `dev`: upstream `dev` plus the same customizations. Never merge development history wholesale into the stable line.
- Original authors, copyright and NOTICE remain intact.

## Automation

Both workflow files live on default branch `main`, where GitHub schedules are evaluated.

`upstream-sync.yml` runs daily at 02:17 UTC or manually. It fetches and merges each upstream line into its matching fork branch, rebuilds generated client artifacts, and uses normal pushes. No new commits means no push. A conflict is aborted and listed in the workflow summary; that branch is not pushed and the run fails. The independent non-conflicting line may still advance. No rebase, force-push or automatic conflict policy is used.

`fork-release.yml` checks every six hours or manually. It does nothing until the repository variable `FORK_RELEASE_ENABLED` is exactly `true`. Leave the variable absent during phase-one validation. The workflow verifies that both fork branches contain their respective latest upstream branches; a stale line fails with instructions to run upstream synchronization, never merging during release.

The version defaults to upstream's latest non-prerelease release. Manual dispatch accepts a stable version override and a `force` boolean. Existing releases are skipped unless forced. Existing tags are immutable; forcing rebuilds the same tagged commit rather than moving its tag. Tags pointing at uncustomized upstream code are rejected, requiring a deliberate version decision instead of rewriting published history.

The version is set only in the ephemeral build workspace (`app/package.json` and `ds-bot/package.json`), not committed to `main` or `dev`. The tag references the selected `main` commit. Build uses Node 24 on `macos-latest`, `npm ci`, and `npm run dist -- --mac zip --arm64` (`dist.mjs` adds `--publish never` once; do not duplicate it).

Only `DS-Bot-<version>-mac-arm64.zip` and `SHA256SUMS.txt` are attached. SHA256 formatting reuses the upstream generator and is tested with the macOS updater parser. A new release is created as draft, both assets are uploaded, then it is published and marked latest. There is no npm publish or Windows/Linux/Android build. Sync and release share concurrency group `fork-maintenance` to serialize repository maintenance runs.

## GitHub settings / phase two

1. Enable Actions for the fork; allow `actions/checkout` and `actions/setup-node`.
2. Allow workflow tokens **read and write** repository permissions (jobs request `contents: write`). No personal access token is required for the workflow.
3. Disable inherited `Release`, `Alpha Release`, `Nightly Release`, `Cut Release`, `Full Package`, `Package & Native` and, if not desired, `Test` in Actions. Keep files in Git rather than deleting them. Upstream synchronization may introduce a new workflow file: recheck its enabled state.
4. Verify `fork-release.yml` and `upstream-sync.yml` exist on `main`, not just `dev`; keep the default branch `main`.
5. Leave `FORK_RELEASE_ENABLED` absent until explicitly authorizing release execution. Then set it to `true` and manually run the first release; subsequent official stable releases are detected by the schedule, after upstream synchronization succeeds.
6. Branch protections must permit normal GITHUB_TOKEN pushes to `main` and `dev`, or automation will fail instead of bypassing protection.
7. The first local fork installation is a separate, explicitly approved phase. The current official installation still checks official updates until replaced by a verified fork build. A force rebuild at the same version does not cause installed clients to update: the updater requires a newer version.

GitHub schedules are best effort, can be delayed, and can be disabled after prolonged repository inactivity. Check Actions failures and keep required repository workflows enabled. This automation is polling, not an instantaneous upstream release webhook.
