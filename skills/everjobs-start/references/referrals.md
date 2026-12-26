# Referrals

Goal: no application goes out ahead of a referral the person can get. Companies and names come only from their words.

- **The list** is a page of the card after the pick (`J ask after-pick`). In sending on your own, kept jobs wait until it is answered. Later: `J referral add|remove <company> --words "<their words>"`, `J referral name <company> <name>`, `J referral list`. You read the companies ("Acme, Inc." is one). Never open LinkedIn for it.
- **While one is pending,** the jobs at that company wait in every mode, a near name too ("Meta Platforms" for "Meta"), until `J referral in <company>` or `J referral without <company>` ("send it without"). A job the person submits or opens themselves never waits.
- **They asked the referrer:** `J referral asked <company>` starts the clock. After 7 days `J ask referral` asks if it is in.
- **The message** to the referrer: `J referral message <company>`, shown as printed. Other words only when they ask: `J referral draft <company>`. They send it. Only when they ask you to: show the message and the address, and after their yes send it with a tool they connected, never through X or LinkedIn. Then `J referral asked <company>`.
- **A link the employee sends** is applied through by the person: `J submitted <key> --referral-link`.
- **"Also worked at" hints** (`J contacts warm`) show who shared an employer with them. Judge from the dates and titles whether they likely worked together before you mention it. A hint is not a referral and nobody is contacted, unless the person says so.
