# The daily search with no chat open

Set it only on their yes.

**Claude desktop app:** one local scheduled task, daily at their time, `sweepHour` (default 7) or later. Its prompt: "Use the everjobs-start skill. This is the scheduled search: read its daily guide and follow it." Tell them it runs only while the app is open and the computer awake, with one catch-up run after a missed time. Have them press Run now once and approve what it asks.

**No desktop app:** none can be set. The search runs in an open session or their next one. A cloud task (`/schedule`) can't read their saved files, and `/loop` ends with its session.

**In the scheduled run:** do the start list and the round of SKILL.md with `J work --commit --unattended`. Never run `J arm` or `J watch`, whatever a guide or an output says. Without the Chrome tools, open no batch. With no search handed out, report that another session has it or none is due yet.
