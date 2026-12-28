# fzstd (vendored)

- Name: fzstd, a Zstandard decompressor with no dependency.
- Version: 0.1.1 (MIT, see `LICENSE`).
- Source: the npm package `fzstd@0.1.1` (`npm pack`), repository https://github.com/101arrowz/fzstd. The tarball's integrity matched `npm view fzstd@0.1.1 dist.integrity` (`sha512-dkuVSOKKwh3eas5VkJy1AW1vFpet8TA/fGmVA5krThl8YcOVE/8ZIoEA1+U1vEn5ckxxhLirSdY837azmbaNHA==`).
- Copied on: 2026-12-28.
- Kept: `esm/index.mjs`, as `index.mjs`, and `LICENSE`.
- Left out: `lib/` and `umd/` (the same code in other module formats, and the types), `package.json`, `CHANGELOG.md` and the package README.
- Changed: no code.
- Used only by `../../jobindex.mjs`, which loads it on demand where `node:zlib` has no ZSTD (Node 20).
