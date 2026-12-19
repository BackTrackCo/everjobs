# Apply

Apply only on the page that `J apply next` hands out, off the deny list of gate 4. The Greenhouse, Lever and Ashby code adapters do not limit where to apply.

**Why "apply yourself":** the report gives the reason for each job.

## Approvals, fill-only and opening pages

- **Apply modes (`J start record --mode`):** `attended` (default), `auto_no_new`, `fill_only` (fills and reads back with no per-job yes; the tab stays open as `fill_ready` until the person submits) and `open_only` (opens the pages only).
- **Ask:** `J ask approve`, the approval card: one page for each complete application (at most 4 in a card; more: one page lists them, then `--group <n>`), references/questions.md "Your yes". `J ask approval --key <job>` asks one job: a sheet with missing facts or legal terms comes back as `step: "facts first"`: follow its `next` and `then`.
- **Legal terms and attestations:** legal terms (privacy notices, terms, arbitration) are the person's own yes unless `J ask auto` allowed terms, asked before the fill with their whole text (`J ask acknowledge --json '{"company","text","link","optional","decline"}'`, then `J agree <key> <label>`). It also offers the form's own decline option when the form has one (required or not), and "Leave it blank" when the field is optional and has none: record either with `J agree <key> <label> --decline`. The approval covers form attestations, except in fill-only (the mode, `J fillonly <key> on` or a `fill_only` rule), where they are asked with the legal terms. The writer says what kind each box is: an attestation (only that the application's own information is true, accurate or complete), a work question (the right to work, sponsorship, a visa, relocation), which it answers for the job's place, or a legal term (anything else, and any box it did not name).
- **Record:** `J approve <key...>` ("Send it"), `J approve --all` ("Send all N"), `J approve <key> --withdraw --skip "<reason>"` ("Not this one"), `J approve <key> --fill-only` ("Fill it, I submit", where the person picks where to apply), or `--via employer|site`. Also `--all --fill-only` or `--no-new`.
- **Open pages (`J open <key...>`, attended only):** opens the exact `https` URL in Google Chrome through the OS, never Claude in Chrome. It opens deny-listed hosts too, because nothing is read, filled or clicked there. Woken turns hold these as `open_ready`.
- **Claude in Chrome:** after a `/chrome` reconnect, run `J chrome set on`: it clears the `chrome_disconnected` and `no_chrome_tools` holds.

## Open the batch

1. **Before:** finish every prepare step (`J sheet build`, EEO, facts) before you open an unattended batch: it refuses commands that change sheets, and new approvals. "Not for me" (`J approve <key> --withdraw --skip "<reason>"`) can still take a queued job out until its last submit check passes. A pending referral holds its jobs in every mode (questions.md, "Referrals").
2. **Open:** `J batch open [--unattended] [--upload <resume>]`.
3. **Dispatch in parallel:** `J apply next --all [--unattended]` returns `handouts`, one job per host (the others wait as `host_busy`). Start browser subagents for the whole set in one message as parallel Agent calls, each in its own tab. Run `J apply next --all` again as hosts free up, and once more after the last one ends: attended, it then prints the line after a send (`say`). The round's writer call (`J write-prompt --round`), `tenjin mcp` search needs and board API reads still run in turn.

## Where the person applies (a job site)

`apply.where` (set at start) is `employer`, `site` (a job site such as LinkedIn or Indeed) or `ask`:
- **Job site (`site`):** in an attended turn, `J site show <key>` opens the job's page there with no question and prints the prepared answers and other job-site links; show them and the link in the reply. With no employer form, `answers` is empty: show the profile `facts` it prints and a short note from the resume. The skill does nothing on that site (no read, fetch, fill, click or sign-in). Woken turns open nothing and hold as `open_ready`. A job with no job-site link uses the employer site.
- **Ask each job (`ask`):** `J ask approval --key <job>` offers `"Employer's site (I apply)"` (`J approve <key> --via employer`), `"<Site> (you apply)"` (`J approve <key> --via site`) and `"Skip this job"`. Unattended turns hold these.
- **After the page opens:** it counts toward `period_max`. On the next attended turn ask once (`J ask applied --key <job>`) and record `J site applied <key> yes|not_yet`, or skip the job with `J approve <key> --withdraw --skip "<reason>"`; applied is recorded only on the person's word.

## A complete sheet before any fill

The person may answer from their phone and cannot touch Chrome, so every required field has an answer before any fill.
- **Unknown required field:** a required live field that the sheet lacks is added by `J sheet check --live`, which holds the job as `needs_facts`; follow its `next`. In an open batch `J answer add` is refused: let the other handed-out jobs finish, run `J batch close`, then save the answer. Ask a fact the sheet already lacks with `J ask facts` (questions.md). A required field found only while filling follows gate 2.
- **Optional fields:** the sheet already holds each optional field it can fill. Leave every other field empty: a value the sheet does not hold fails the read-back.

## The browser subagent (Agent `model: "haiku"`, one per application)

Put gate 8's rules in its task (nothing in code sees its clicks), with only the handout's `url`, `hosts`, `fields` and resume path. Copy `fields` from this handout, never from an approval card: the sheet can change after the card. The browser fills exactly these fields, plus the `alsoFill` of `J sheet check --live`. Fill and submit happen in one browser pass after the yes (never pre-fill before approval), with a read-back against the sheet hash stopping any difference before submit. Non-API systems (Lever, Ashby, custom sites) do a Pass 1 read at prepare time and close the tab.

On the first read and in Pass 1, inspect the application's live controls, including any embedded form. Never build or check a sheet from screenshots alone. If you cannot read the full form, stop with `--kind no_apply` before building a sheet, filling or uploading.

1. Open the handout URL in its own tab. Check every page, including a lookup result or a followed link, for [scam signs](slice.md#warnings-never-skip-for-these). If the page is fraudulent, stop with `--kind no_apply`. If new evidence raises concern, stop before filling or uploading. Have the parent record the evidence in a `warn` with `"hold": true` via `J ops` and wait for the person's yes on this page.
2. **The first read (the `url` of a `prepare_due` item):** check that the page is this same job and still open. If it has the application, read the form there. If it sends you to another site to apply, you may follow that link once when its host is not on the deny list, then check again that it is the same job. Give code the page that has the form: `J sheet build <key> --questions <file> --url <page>`. At a sign-in or an account creation, stop with `--kind login` or `account`. When the page is not this job, is closed or has no way to apply, stop with `--kind no_apply`. Code then looks once for another page.
3. **Pass 1:** read the live form and return `[{"label","required","type","maxLength","options","kind"}]` for `J sheet check <key> --live <file>` (`kind` is your reading of a required field the posting did not list: `legal` for an agreement or consent box, a background check included, `attest` for a statement that the information is true, and `fact` for a question about the person that only their own answer settles, such as a conviction question; leave it out for the rest), each option label word for word (never a summary such as `"1..12"`). A date in several controls is one field: `"type":"date"`, `"parts":[{"name":"Month","options":[...]},{"name":"Year","options":[...]}]`. Missing or changed fields stop the job, and so does a redirect to another host than the page you built the sheet for, unless that host is in the handout's `hosts` (stop with `--kind no_apply`; the one link that the first read may follow is not a redirect). When the check adds fields that the sheet answers itself (`alsoFill`), fill them too, and use its `sheetHash` from then on.
4. **Pass 2:** fill with `form_input`. Resume: run `J uploads stage <key>`, upload exactly the path it prints with `file_upload`, then run `J uploads unstage <key>` at once, on success or failure. Read the values back from the form state (`read_page`; at most one screenshot, never a screenshot alone; date parts as `"parts":[{"name","value"}]`) for `J sheet readback <key> --read <file>`, and follow its `next` on a mismatch.
5. **Submit:** only when `handout.submit` is true (never in a dry run or fill-only) and `J may-submit <key> <sheet hash>` says yes right before the click. Return the status, the filled fields JSON and any problems.
6. **Outcome:** record `J ops` transition `submitted` with the URL, filled fields and confirmation text. Say "submitted"; say "confirmed" only on a page or email confirmation.

## Stops and the end of a round

- **Stops:** `J stop <key> --kind upload_blocked|captcha|login|email_code|assessment|account|no_apply|unknown_field|injection_suspected|chrome_disconnected|no_chrome_tools`. A stop on one job leaves the others running. If Chrome tools are missing or fail, never retry on another model. Resume a resolved stop with `J unpark <key>`.
- **Events that end the round:** `chrome_disconnected` and `no_chrome_tools` (any batch) and `captcha` (unattended batch). Code closes the batch on each (`batchClosed: true`), so `J may-submit` says no for every open job. On `chrome_disconnected`, tell the person to run `/chrome`. Code also closes an unattended batch at the end of its round, and any batch after 2 hours idle; an attended batch otherwise stays open until `J batch close`.

## Unattended and fill-only

- **Unattended:** until the person has seen one filled form, the handout is a dry run (`handout.dryRun`), one job only: fill it, then `J dryrun record <key> '<json>'`. Nothing else is filled while it waits (`test_form_waits`): the person sees it in an attended turn (`J ask dryrun`), and their "Send it" is `J dryrun confirm`, then `J approve <key>`. A switch to sending on their own after 3 applications they okayed went out needs no dry run: those count as the test form. A new answer waits as `new_answer_needs_yes` unless `J ask auto` allowed answers. The report shows the draft; `J writing approve <key> [--edits file.json]` saves it and ends the hold.
- **Fill-only (`J fillonly <key> on` or a `fill_only` rule):** the handout has `submit: false, fillOnly: true`. Fill, read back, leave the tab open and run `J fill done <key>` (`fill_ready` notification); record `J submitted <key>` once the person submits.
- **Submit a filled form from the phone:** on `fill_ready`, `J ask approval --key <job>` offers `"Submit it now"`, `"I'll submit in Chrome"` and `"Not this one"`. Run `J approve <key> --submit-now` only when the person chooses "Submit it now", then follow its `next`. While a referral holds the job, both refuse: the person presses submit in Chrome or waits.
