# What the person wants

Keep each preference in one place. Preserve the person's words and how strongly they feel. A preference can guide a choice without setting a hard limit.

Update only what changed, remove anything they withdrew and briefly confirm the change. If the meaning or scope is unclear, ask before saving. If everjobs cannot honor a request, explain what it can do and wait for their choice.

| What they tell you | Where it lives |
| --- | --- |
| What they want or refuse in a job: the work, the pay, the kind of company, words in a posting, a kind of job to hold for their yes | the note |
| The role | `J profile set '{"search": {"role", "roleWords", "variants"}}'` |
| Where they work | `places` (exact cities, `[]` for only remote) and `search.remote` (`true` takes remote too, `false` is in person or hybrid only; leave it out when they did not say) |
| Where they need a visa or sponsorship | `J fact set work_status "<their words>"` |
| A company to skip, or to fill and never submit | `J rules add`, `exclude_company` or `fill_only` |
| How applications go out, how often you search, how many jobs, where to apply | `J start record` |
| Freelance or contract work | `J freelance set off\|also\|only` |
| How their writing sounds, or a limit on what is written for them | `J writing rules add --words "<rule>" [--replace <old rule>]`, `J writing rules remove --words "<rule>"` |
| A box that says they did not use AI | `J rules add --effect ai_use --value always\|never` |
| Quiet hours, no pushes, days until a referral follow-up, days of events | `J rules add`: `notify_quiet_hours`, `notify_off`, `referral_delay_days`, `events_window_days` |
| Paid extras, hiring managers, events | [money.md](money.md), [contacts.md](contacts.md), [events.md](events.md) |

For a pause, see SKILL.md, "The round".

## The note

One short text in their words, 200 words at most. The check reads it with every job, and the writer reads it with every form that asks about pay. `J prefs show` prints it, `J prefs history` the old ones. `J prefs set --file <file>` saves the whole new text and keeps the old one with its date. Add `--wants same` only when no want changed, else the waiting jobs are read again.

- When their feedback changes a preference, revise the relevant part of the note. Keep exceptions with the rule they qualify. A decision about one job applies only to that job unless they say otherwise.
- **Pay** stays in their words, with the currency code, base or total, and the lowest they take if they said it. Read the currency from their words and what you know of them ("$150k" from a person in the US who looks there is USD), say which one you took, and ask only when it is unclear.
- **A kind of job to hold for their yes** ("hold companies over 50 people for me") is a line that tells the check to add a hold warning to those jobs. It never lowers a score.
- For a person who works only remote, say where they can work from.

## Rules

`J rules add --effect <e> --value <v> --words "<their words>"`, or `--from-choice "<the label they chose>"` after a card. `J rules` lists them, `J rules remove <id>` ends one.

- **A company:** resolve it once from what you know: `--value "<its exact name>" --aliases "<other names>" --domain <its site>`. Only those match. A company with a similar name ("Meta Platforms" for "Meta", never "Metabase") waits: ask whether it is the same one, then `J rules cover --company "<its name, exactly>" --answer same|other`.
- **Several rules to settle at once:** ask them as one card you build (SKILL.md, "Asking").

## How you work for them

`J start record` with only the parts that change. It keeps the rest and prints what to say. To ask one part as a card: `J ask plan --part mode|frequency|positions|where`.

- `--mode`: `open_only` finds and opens jobs, `fill_only` fills and they press submit, `attended` sends each one after their yes, `auto_no_new` sends on its own ([apply.md](apply.md), "Sending on your own", before you switch).
- `--frequency daily|twice_daily|weekly` or `--every "<interval>"`, from every hour to every 30 days.
- `--catch-up <n>` for the first round and `--per-round <n>|none` for each one after, or `--no-limit`. The default is 20, then 5 a round; the next size up is 40, then 10. It counts new jobs in a round, whatever the interval. It is a most, not a target. When you send on your own it also caps what goes out in a round, and the rest wait, ranked, for the next one.
- `--where employer|site|ask`: the employer's site, a job site where they apply themselves, or a question for each job.

A few settings have no command of their own. Set them with `J profile set '<json>'`, which refuses a bad shape and says why: `hn` and `yc` (search there, true or false), `windowDays` (how old a posting may be), `includeOld` (older ones too), `sweepHour` (the hour of the daily search, 0 to 23) and `unattended` ([apply.md](apply.md), "Sending on your own").
