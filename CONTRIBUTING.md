# Contributing

Read [AGENTS.md](AGENTS.md) first. Its critical rule decides what goes in code and what the model decides.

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
