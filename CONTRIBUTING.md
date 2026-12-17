# Contributing

Read [AGENTS.md](AGENTS.md) first. Its first section, "Who decides what", says what goes in code and what the model decides.

This repo also holds a dev catalog, `everjobs-dev`, for testing a branch or `main` before a release. A release moves the pinned commit in the eververb catalog (BackTrackCo/eververb). Do not install the dev catalog next to `everjobs@eververb`.

```sh
npm test            # node --test, no dependencies, no network
npm run check:dashes
```

Tests use recorded board responses in `tests/job-search/fixtures/` and a temporary `HOME`. They never touch real settings, state or Tenjin config.

`skills/everjobs-start/NOTICE.md` credits the third-party material the skill builds on.
