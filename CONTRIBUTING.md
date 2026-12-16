# Contributing

Read [AGENTS.md](AGENTS.md) first. Its critical rule decides what goes in code and what the model decides.

This repo also holds a dev catalog, `everjobs-dev`, for testing a branch or `main` before a release. A release moves the pinned commit in the eververb catalog (BackTrackCo/eververb). After the tests pass on `main`, `.github/workflows/release-pin.yml` opens that pull request by itself when the repository secret `CATALOG_PIN_TOKEN` is set (it does nothing without it), and a person merges it. A release keeps the saved data readable by the version before it: keep `SCHEMA_VERSION` unless the older code would misread the file. Do not install the dev catalog next to `everjobs@eververb`.

```sh
npm test            # node --test, no dependencies, no network
npm run check:dashes
```

Tests use recorded board responses in `tests/job-search/fixtures/` and a temporary `HOME`. They never touch real settings, state or Tenjin config.

`skills/everjobs-start/NOTICE.md` credits the third-party material the skill builds on.

A release reaches a running loop by itself: the old `J` passes calls to the installed version. When a release removes a kind of hold, it ships an upkeep item that clears that hold (see `lib/upkeep.mjs`), because saved holds stay until something clears them.
