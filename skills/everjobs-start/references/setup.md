# The first run

Goal: from a resume to a first list of jobs. Ask only what the next step needs; the rest comes when it matters. Never ask what the resume or a reply already answers: leave that question out. Do not stop halfway.

The task list is `J start status` `steps`, word for word (never write the steps as text). Mark each one when it ends: "Read your resume" after `J resume set`, "Your preferences" after `J start record`, "Find your first jobs" after the first `J report`.

## In order

1. **The resume.** Say the `next` of `J start status` as given, and wait. Then run `J tenjin`, `J chrome set on|off` and `J rc set on|unknown`, which the steps below read, and save what they give:
   - a file: `J resume set --file <file>`. Read a PDF or a Word file yourself, then save its text with `--text`.
   - pasted text: `J resume set --text` (standard input). Forms that need a file wait until they give one (`needs_resume_file`).
   - a public link, a LinkedIn profile too: `J resume set --url <link>`. When it could not be read, say what `say` or `ask` gives, and wait.

   Never ask where a file is, and never search their files.
2. **What the resume says.** Read it yourself and ask nothing: first and last name, email, phone and LinkedIn link (`J fact set first_name|last_name|email|phone|linkedin`), and the role, role words (synonyms and levels), title variants and the YC page that fits, for example `J profile set '{"search": {"role": "backend engineer", "roleWords": ["golang"], "variants": ["platform engineer"], "ycRole": "software-engineer", "sources": {"role": "resume"}}}'`. Where they want to work comes from step 4, not from the resume. Only when the role is really open, ask one choice: `J ask resume --json '{"header","question","guess","next"}'`.
3. **Their own setup.** When Claude's skill list shows job skills of theirs, offer once to bring them over: "Bring them over (Recommended)" or "Start fresh". Leave resume tailoring out of the offer. On a yes, follow [import.md](import.md).
4. **The quick questions.** `J ask plan`. Say its `first` as one plain message, with what you read from the resume in place of the `<...>` line, and wait. Save each part of the answer in its place ([preferences.md](preferences.md)): the cities, remote, their visa words, freelance or contract work if they want it, the companies to skip, and the first note, from the resume and their words. Ask and say nothing between the two messages: step 7 says it all back.
5. **How it works for them.** Its `second`, as printed, asks how much to do for them. Run `record` with the mode their answer means (`modes`; a number names one) and their words. A yes or no clear answer is the default, `attended`. A different schedule, amount or place to apply goes in the same record (preferences.md, "How you work for them"). Add:
   - `--later "<their words>"` when their words leave room for more later: a yes to the default does. Not when they want only the search, or say no.
   - To send automatically from the start, `J ask auto` first, then `--mode auto_no_new --also <its value>` ([apply.md](apply.md), "Sending automatically").
6. **The money choice.** [money.md](money.md), "The card at setup".
7. **Say it back and search.** Say the `say` of `J money pick`. Then the first round (`J work --commit`, [search.md](search.md)) and `J report`, in this same session. `J watch` last.

## The first list

There is no stop for a pick: the first jobs go on as in any round. The list is the jobs the short `J report` names: give only those as one numbered list, each with its link and its reason, then its line about saved jobs, when it has one, in one line. The saved jobs are listed only when the person asks.

- When it starts with "I found no good fits yet", fill its `<...>` from the reasons listed under it: what most skipped jobs were, and the one change that would find more. On a yes, save the change.
- When they name jobs to go after, read what they meant and run `J keep <key...>`, with `--ask-first` when they want to see it before it goes out. "All" means the jobs on the list.

## The card after the first forms

Once the forms of the first jobs are read, run `J ask after-pick`: who can refer them, then the missing form answers. Do what its `next` says. On a wake, ask nothing: the jobs wait, and one push tells them.
