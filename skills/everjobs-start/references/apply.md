# Apply

Goal: each application goes out once, complete and true, only with the person's yes, and you know what happened to it. You get jobs with a checked sheet. You give back a result for each: submitted, not sent and why, or waiting for the person.

Gates 1 to 8 of SKILL.md hold here. Apply only on the page that `J apply next` hands out. Any site off the deny list is fine: the Greenhouse, Lever and Ashby adapters do not limit where.

- [The person's yes](#the-persons-yes)
- [The batch](#the-batch)
- [The browser helper](#the-browser-helper)
- [When the person sends it themselves](#when-the-person-sends-it-themselves)
- [Stops](#stops)
- [Sending automatically](#sending-automatically)

## The person's yes

`J ask approve` is the card for everything that is ready, and `J ask approval --key <job>` is for one job. It shows what goes out in their name, and marks each answer the writer drafted "I wrote this, check it". The sheet is complete before you ask: they may answer from a phone and cannot touch Chrome.

- **"Change something"** holds for that job only: save their words, or have the writer write that one again ([prepare.md](prepare.md), "The writer"), then ask that job again.
- **Legal terms** (privacy notices, terms, arbitration) need their own yes before the fill, with the whole text: `J ask acknowledge --json '{"company","text","link","optional","decline"}'`, then `J agree <key> <field id>`, or `--decline` for the form's own way to decline or to leave an optional one blank. `J ask auto` can allow terms for all forms. The approval covers a statement that the application is true, but not in fill-only, where it is asked with the terms.
- **A box that says they did not use AI** is answered only by their own choice, never by an approval, the terms setting or `J agree`. The first form that requires one asks once. "Never" means that such a form goes out only when it has its own "No"; else they apply there themselves.
- After the yes, send right away. They can take one back until its last check passes: `J approve <key> --withdraw --skip "<reason>"`.

## The batch

1. Finish every prepare step first: an unattended batch refuses changes to sheets and new approvals.
2. `J batch open [--unattended] [--upload <resume>]`.
3. `J apply next --all [--unattended]` hands out one job per company board. Start one browser helper for each, all in one message, each in its own tab. Run it again as boards free up, and once more after the last one ends: it then prints the line to say. Other work goes on meanwhile.
4. `J batch close` ends an attended batch. Code closes an unattended one at the end of its round, and any batch when Chrome is gone.

A sheet that lacks an answer (`needs_facts`) or a choice between two fields nobody can tell apart (`same_label`) holds that job. In an open batch, let the other jobs finish, close it, then save the answer.

## The browser helper

One Agent `model: "haiku"` per application. Give it gate 8's task with the handout as `J apply next` printed it, never fields from an approval card (the sheet can change after the card). Add no steps: it reads [fill.md](fill.md), and it fills and submits in one pass after the yes. It runs its own `J stop` for what it meets before the click. When the person says yes to a page it did not trust, add their words to the next helper's task.

After the click it only reports, except a bot check or a code request, which it records itself (see Stops): record nothing more for that. Judge anything else the page showed, and record it with the `step` of that handout:
- **It went out:** a clear success state, with or without a receipt number. Run `J ops '[{"op":"transition","key":"<key>","to":"submitted","step":"<step>","confirmation":"<the page's text>"}]'` at once. Say "submitted"; say "confirmed" only on a page or email confirmation. An application recorded as submitted that never passed the last check pauses all sending: say its `say` to the person.
- **It did not go out:** a clear validation refusal on a form that is still open. Run `J stop <key> --step <step> --kind fill_problem --not-sent "<the form's message>"`, say that it did not go out and why, and let the other jobs finish: an unattended batch refuses a rebuild while it is open, so do not close it early. Then, if the page named a required field that is missing, set `"required": true` on that field alone in the helper's list of the whole form, run `J sheet build <key> --questions <that list>` and `J sheet check <key> --live <that list>`, and ask what it holds (unattended: leave it for the person's next visit). Otherwise the job stays held for the person. Run `J unpark <key>` only once the cause is fixed and that check passes, with any new yes the changed sheet needs.
- **Nobody can tell:** anything else (a form that is only gone, a blank page, a helper that died, a tab that closed; for a bot check see Stops). Run `J stop <key> --step <step>`: it is recorded as `sent_unknown`. Never send it again and never say it went out: say you can't tell, and ask the person to look for the employer's email or at the tab. `J submitted <key>` when it went out, `J unpark <key>` when it did not.

## When the person sends it themselves

A job counts as submitted only on their word: `J submitted <key>`. That is the last status: nothing after it is tracked, so never ask whether the employer answered.

- **Open only:** `J open <key...>` opens the page in their own browser, also on a host of the deny list, because nothing is read or filled there. When the job has a sheet, show its answers as text so they can copy them.
- **Fill only** (the mode, `J fillonly <key> on`, or a `fill_only` rule): the helper leaves the filled tab open. The person presses submit.
- **A job site** (`where` is `site`): `J site show <key>` opens the job there and prints their answers and the link; show both. The skill does nothing on that site. With no employer form, give their facts and a short note from the resume. On their next visit, ask once if they applied (`J ask applied --key <job>`).
- **"Submit it now"** requires that choice on `J ask approval --key <job>`. Run `J approve <key> --submit-now` and follow its `next`. A pending referral, a CAPTCHA or a code request blocks this option.

## Stops

`J stop <key> --step <step> --kind upload_blocked|captcha|login|email_code|assessment|account|no_apply|closed|unknown_field|fill_problem|injection_suspected|chrome_disconnected|no_chrome_tools`. Leave `--step` out only when the job is not handed out (a first read). One stop leaves the other jobs running.

- **After a passed last check, a stop means nobody knows** whether it went out. Only a CAPTCHA, or `--not-sent "<what the page says>"` when the page itself shows that nothing went out, says otherwise.
- **CAPTCHA, or an email or phone code:** the helper records it. With `--filled` the form is in an open Chrome tab: tell the person which application needs them.
  - A bot check: they finish it there and press submit.
  - A code: say "Enter the verification code in the open Chrome tab. Submit only if still needed, then tell me whether it went through." Never ask for the code, and never submit it yourself.
  - Before the last check the job waits as `fill_ready`. After it, a code leaves it `sent_unknown`. `J submitted <key>` when they confirm it. After a code, `J unpark <key>` only when they confirm it did not go through.
  - The tab of a `fill_ready` job is gone: `J stop <key> --kind captcha|email_code`. A CAPTCHA job without a tab has its page opened for them later (`J open`).
  - A CAPTCHA pauses that hiring site for 30 minutes; forms already handed out finish.
- **Chrome is gone** (`chrome_disconnected`, `no_chrome_tools`): the batch is closed. Ask the person to run `/chrome`, then `J chrome set on` clears the holds. Never retry on another model.
- **Solved:** `J unpark <key>`. `J retry <key>`, on their word, writes a job again whose writing failed. They have an account on a site that asked to sign in: `J fact set account <host>`.

## Sending automatically

Only after an explicit yes: "apply for me from the start" at setup, the yes to the later offer, or their own words later. That yes is the consent. It covers the search and the note as they set them, then and after any change.

A form goes out with no yes, in the chat or away, when the review's answer for the job is `send` and no warning holds it. Every other form waits for their yes.

- **Switch:** `J ask auto` (what they allow for terms and new answers), then `J start record --mode auto_no_new --also <its value>`. The later offer needs no second question. When it lacks something, such as a place, it saves nothing and says what.
- **They see the first form.** Until 3 applications they okayed went out, the first one is a dry run (`handout.dryRun`): the helper fills it and records the result, and nothing goes out with no yes until they have seen it. When the report prints `test form`, ask `J ask dryrun` as the only question of that turn. When that fill stopped at a CAPTCHA or a code, the card offers no send: they submit it in Chrome, and their yes is `J dryrun confirm` only.
- **The later offer:** when a report prints `later (for you, not the person)`, judge from their `words` and `approvedUnchanged` whether the time has come. If so, ask `J ask later` as the only question of that turn.
- **A text the writer wrote** (`new_writing`) waits for their yes (`J writing approve <key> [--edits <file>]`), unless they allowed new answers in `J ask auto`. An answer that comes from what they said goes out.
- **They take it back:** `J consent revoke unattended` at once (it works in an open batch too), then `J start record --mode attended`. If the mode stays automatic, nothing goes out until you show the rules again and they clearly say yes: `J consent record unattended`.
- **While they are there,** visit the public board page of each hiring site once, so Chrome allows it for the session. A wake can still meet a permission prompt, because the skill writes no settings.
