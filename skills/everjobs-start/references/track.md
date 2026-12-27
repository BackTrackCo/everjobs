# Track applications

- **Application statuses:** `submitted` is the last one: nothing after the submit is tracked, and the person is not asked about it. A posting that goes ends as `closed`.
- **Skip reasons** start with `work`, `level`, `place`, `pay`, `company`, `closed` or `not a job` (references/slice.md).
- **The push:** when `tell` is there, send one push (PushNotification) of at most 190 characters that names each kind of thing that waits; give only numbers and companies that are in `tell`. If no push can go out, say once how to turn on phone notifications: type /rc to follow along on the phone, and in /config turn on "Push when actions required" and "Push when Claude decides". When it did not go out only because the person is at the computer, say nothing.
