# Contributing

Read [AGENTS.md](AGENTS.md) first.

This repo also holds a dev catalog, `everjobs-dev`, for testing a branch or `main` before a release. A release moves the pinned commit in the eververb catalog (BackTrackCo/eververb). An install copies the whole pinned commit, so never pin a commit of `main`: it holds the tests and the evals. Do not install the dev catalog next to `everjobs@eververb`.

```sh
npm test            # node --test, no dependencies, no network
npm run check:dashes
```

To release, build a commit with only the plugin's files, push it as a tag, and pin it as the `sha` in eververb:

```sh
git fetch origin &&
  commit=$(sh scripts/release.sh origin/main) &&
  git push origin "${commit}:refs/tags/release-$(git rev-parse --short origin/main)" &&
  echo "pin this sha: $commit"
```

Tests use recorded board responses in `tests/job-search/fixtures/` and a temporary `HOME`. They never touch real settings, state or Tenjin config.

`skills/everjobs-start/NOTICE.md` credits the third-party material the skill builds on.

A release does not reach an open session, which keeps the version it started with. `scripts/jobs.mjs` only refuses the calls of a session from before the rewrite of the skill. When a release removes a kind of hold, it ships a repair of saved state that clears that hold, added where `lib/store.mjs` loads the state (there is none yet), because saved holds stay until something clears them.
