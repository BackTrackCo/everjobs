# The first run

Goal: from a resume to a first list of jobs the person picks from. Ask only what the next step needs; the rest comes when it matters. Never ask what the resume or a reply already answers: leave that question out of the message, and skip a message with no question left. Do not stop halfway.

The task list is `J start status` `steps`, word for word (never write the steps as text). Mark each one when it ends: "Read your resume" after `J resume set`, "Your preferences" after `J start record`, "Find your first jobs" after the first `J report`, "You pick the jobs" after `J keep` (with `--no-pick`, right after `J start record`).

## In order

1. **The resume.** Say the `next` of `J start status` as given, and wait. Then run `J tenjin`, `J chrome set on|off` and `J rc set on|unknown`, which the steps below read, and save what they give:
   - a file: `J resume set --file <file>`. Read a PDF or a Word file yourself, then save its text with `--text`.
   - pasted text: `J resume set --text` (standard input). Forms that need a file wait until they give one (`needs_resume_file`).
   - a public link, a LinkedIn profile too: `J resume set --url <link>`. When it could not be read, say what `say` or `ask` gives, and wait.

   Never ask where a file is, and never search their files.
2. **What the resume says.** Read it yourself and ask nothing: first and last name, email, phone and LinkedIn link (`J fact set first_name|last_name|email|phone|linkedin`), and the role, role words (synonyms and levels), title variants and the YC page that fits, for example `J profile set '{"search": {"role": "backend engineer", "roleWords": ["golang"], "variants": ["platform engineer"], "ycRole": "software-engineer", "sources": {"role": "resume"}}}'`. Where they want to work comes from step 4, not from the resume. Only when the role is really open, ask one choice: `J ask resume --json '{"header","question","guess","next"}'`.
3. **Their own setup.** When Claude's skill list shows job skills of theirs, offer once to bring them over: "Bring them over (Recommended)" or "Start fresh". Leave resume tailoring out of the offer. On a yes, follow [import.md](import.md). When there is nothing to offer, do not ask and do not search files: say in one line that they can bring job skills or notes at any time.
4. **The quick questions.** `J ask plan`. Say its `first` as one plain message, with what you read from the resume in place of the `<...>` line, and wait. Save each part of the answer in its place ([preferences.md](preferences.md)): the cities, remote, their visa words, the companies to skip, and the first note, from the resume and their words. Ask and say nothing between the two messages: step 7 says it all back.
5. **How it works for them.** Say its `second` as printed, as one plain message, and wait. Run `record` with the mode their answer means (`modes`; a number names one) and their words. A yes or no clear answer is the default, `attended`. A different schedule, amount or place to apply goes in the same record (preferences.md, "How you work for them"), and so does `--freelance off|also|only` when they brought it up. Add:
   - `--later "<their words>"` when their words leave room for more later: a yes to the default does. Not when they want only the search, or say no.
   - `--no-pick` only when they want to fill or send from the very start.
   - To send automatically from the start, `J ask auto` first, then `--mode auto_no_new --also <its value> --no-pick` ([apply.md](apply.md), "Sending automatically").
6. **The money choice.** [money.md](money.md), "The card at setup".
7. **Say it back and search.** Say the `say` of `J start record`: what everjobs understood, and that it is looking now. Then the first round (`J work --commit`, [search.md](search.md)), then the pick, in this same session. `J watch` last.

## The pick

Until they pick, no job from the first list is prepared, filled or sent. Jobs found later follow the apply mode. With `--no-pick` or `open_only` there is no pick, and the first jobs go on as in any round.

- `J report` gives only the pick while it waits: a `say` with the numbered jobs, and the `keys` in that order. Say it with nothing before or after it. The numbers stay fixed once shown.
- When it starts with "I found no good fits yet", fill its `<...>` from the reasons listed under it: what most skipped jobs were, and the one change that would find more. On a yes, save the change; the pick then waits for the jobs of the next search.
- Read what they meant and run `J keep <key...>`, with `--ask-first` when they want to see it before it goes out, or `J keep --none`. A job they ask for later is kept by its key too.

## The card after the pick

Once the forms of the kept jobs are read (with `--no-pick`, of the first jobs), run `J ask after-pick`: one card with who can refer them, then the missing form answers. Make its cards in order and record as its `next` says, then `J ask after-pick --done`. On a wake, ask nothing: the jobs wait, one push tells them, and the card is ready when they are back.
