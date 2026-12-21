# libphonenumber-js (vendored)

- Name: libphonenumber-js, a phone number parser with no dependency.
- Version: 1.13.19 (MIT, see `LICENSE`). Its phone metadata comes from Google's libphonenumber (Apache License 2.0).
- Source: the npm package `libphonenumber-js@1.13.19` (`npm pack`), repository https://gitlab.com/catamphetamine/libphonenumber-js. The tarball's integrity matched `npm view libphonenumber-js@1.13.19 dist.integrity` (`sha512-8M4x3urCocM+QsOy5jX4GQkWFBMCBQEw9GUO8ydnWmeiZhRV9cRLFAnDR/dkwEnlJWNGfe8sBL2/xaAiOf4yNw==`).
- Copied on: 2026-12-21.
- Kept: one file, `bundle/libphonenumber-min.js`, as `libphonenumber-min.cjs`. The new ending makes Node read it as CommonJS inside this ES module package.
- Changed: no code. The last line, which names a source map that is not shipped, stays as upstream has it.
- Used only by `../../values.mjs`, to tell if two written forms are the same phone number, and which country a number is from.
