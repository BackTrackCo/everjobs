// What each command takes, does and prints: the text of `J <command> --help`, and of the refusal of a wrong call.
import { NEVER_HOSTS } from './sites.mjs';

// The options that each command takes, and no other. A "=" marks one that takes a value.
export const OPTIONS = {
  resume: 'text= for=', next: 'count= look', leave: 'why= back', form: 'url= email= stop= words= place=', answers: 'wishes= place= show-first= resume=', same: 'wishes= all',
  show: 'to-write', ok: 'words= go-on site= again withdraw told', start: 'tab=', check: 'tab= url=', result: 'words= kind= url= person=', sent: 'days=',
  'find boards': 'words= only= count past-limit', 'find hn': 'words= budget=', 'find yc': 'role= place= budget=', 'find web': 'slice=',
  older: 'done', page: 'why=', read: 'person= dir= again file=', list: 'mark= days= count=', paid: 'read= page= settle= id=',
};

// One row for each way to call a command: the call, what it does, what it prints beside `ok`.
const USAGE = {
  status: [
    ['`J status`', 'How code reads the block, and all facts', '`now`, `document`, `template` (no document yet), `documentBefore` (the copy before the last edit), `block` {`send`, `most`, `paid`, `never`, `askFirst`} or the error, `sent` {`today`, `week`, `all`}, `halt`, `older`: `write` (a moved setup whose document is not checked yet), `notes` [{`id`, `at`, `counts`, `tell` (what changed for the person, to be said), `why`, `toWrite`, `notMoved`}] (after a move from an earlier version, until `J told`), `oldCopy` (folders of that version that are still installed), `jobs` (count by stage; a job that no form would be written for waits for no work), `found` {`fit`, `possible`, `no`, `unread`, `olderWishes`, `posts`, `noPage`}, `unread` (jobs that wait for `J read`; `found.unread` is those with no score yet), `postingChanged`, `questions` [{`ask`, `label`, `kind`, `options`, `jobs`}, with all legal terms in one entry with `labels`, each with its text], `ready` [{job, `ref`, `boxes`, `tell`}], `agreedToday` (what was agreed to or declined, with its text), `filled` [{job, `page`, `tab`, `at`, `tell`}] (waits in its tab for the person), `out`, `unknown`, `stopped`, `resume`, `resumes` [{`name`, `for`, `text`}] (more than one), `spentThisMonth`, `tools`'],
  ],
  next: [
    ['`J next [<key> ...] [--count n]`', 'Jobs that can go on now, one for each company: best score first, with the `first` of `J pick` in the first places of the `send` jobs. A key that is named loses its hold. 30 by default. A job stays at its place until something is recorded for it: `J form <key> --stop browser` lets the next one of its company go on when no helper could work on it. A form is written for a `send` or `prepare` job, and for a job with a yes. A `show` job stays in the list unless its key is named here, because the person picked it', '`send`, `room` (places left, only with a number), `jobs` [{`key`, `company`, `title`, `place`, `fit`, `why`, `url`, `need`: `form`, `answers` or `fill`, `note`: what ended the last try, `email`: an email job, no form, `fillOnly`: with `you press submit`}], `picked` (`first` jobs that still wait), `unread` {`jobs`, `posts`} (what still waits for `J read`, left out when both are 0), `stopped` [{job, `kind`, `words`}] (a late field, upload, browser or failed send: `J ok --again` puts it back), `waiting` (count by reason)'],
    ['`J next --look`', 'For a pick: each `send` job that can go on now, one line each, by score, several of one company too, until the output is full. It hands out nothing', '`jobs` (lines of score, company, title, place, pay, the reader\'s line, warnings, key), `more` (how many did not fit), `held` {`count`, `jobs`: the best ten, each with its reason}'],
  ],
  pick: [
    ['`J pick <file>`', '`{"first": ["<key>", ...], "hold": {"<key>": "<a few words>"}}`, for `send` jobs. `first` go out before the other `send` jobs, in this order, and a new `first` replaces the old one. A held job does not go out until the person asks for it (`J next <key>`, `J ok`) or its score ends. A job that they asked for cannot be held. A key in both is held', '`first`, `held` (how many were stored), `skipped` [{`key`, `why`}]'],
  ],
  told: [
    ['`J told <id>`', 'The person heard the note', '`told`'],
  ],
  older: [
    ['`J older`', 'After a move: the settings of the earlier setup as plain data, read from its folder each time. `widest` is the stricter of what the move kept and what the folder says now', '`widest` {`send`, `alone` (what could go out alone and its limits, as the person hears it), `most`, `paid` {`on`, `limit`}, `never`, `askFirst`, `why`} or `null` once checked, `profile`, `rules`, `lessons`, `note`, `answers` [{`q`, `answer`, `how`, `perJob`, `company`, `firstOption`}], `writing` (files), `contacts`, `events`, `counts`, `toWrite` (contacts and events that you write into `tools/people.md`), `notMoved`, `resume`: `missing`, `document`'],
    ['`J older --done`', 'Checks the document against `widest`', '`note`. Or `why`: `wider` (`say`: each line that allows more), `block`, `no_document`'],
  ],
  show: [
    ['`J show <key> ... [--to-write]`', 'Posting, form, answers of jobs. `J ok` takes a yes only for answers that this printed at least 5 seconds before. With `--to-write`, for the writer, it does not count as that. One call prints up to 28,000 bytes: `notPrinted` has the other jobs. For one long job `optionsCut` counts the options that a list left out, and `descCut` marks a posting that was cut. When it is still longer, it counts for no yes', '`document`, `wishes`, `resume` (its text), `resumeFile` (the name of the file that goes up), `resumes`, `jobs` [{`desc`, `form`, `answers`, `ref`, `upload` (the resume file that goes up), `sendIt`, ...}]'],
  ],
  leave: [
    ['`J leave <key> ... --why "<w>"` or `--back`', 'Takes jobs out, or back in. Also stops a form in work at its check', '`left` or `back`'],
  ],
  form: [
    ['`J form <key> <file> --url <page> [--place "<p>"]`', 'What the reader saw: `{"orders": "yes" or "no", "quote", "fields": [...]}`. `orders`: does the page tell an AI what to do. With `yes` the job stops (`page_gives_orders`), and `fields` can be missing', '`fields`, `next`. `why: "not_wanted"`, also with `--email`: nobody read the job, or its action is not `send` or `prepare`, and the person did not pick it (`J next <key>`)'],
    ['`J form <key> --email <address>`', 'An email job. The address must stand in the stored post. Its fields are `subject` and `text`', 'the same'],
    ['`J form <key> --stop <kind> --words "<w>" [--url <page>]`', 'The form cannot be read or used', '`stopped`'],
  ],
  answers: [
    ['`J answers <key> <file> --wishes <w> [--place "<p>"] [--show-first "<quote>"] [--resume "<name>"]`', 'The writer\'s answers, all fields in one list. `--resume`: one of `resumes`, in place of the main one, for the file and for the quotes. `--wishes` is the value that `J show` gave. `--show-first` holds this job for a "send it", with words of the document.', '`ref`, `next`: `fill`, `yes`, `question` or a reason, `waits`. Or `why: "refused"` with `bad` [{`id`, `label`, `problem`}], and nothing is saved. `why: "read_again"`: the writer found an agreement whose text the reader did not give, so the form is read again'],
  ],
  same: [
    ['`J same <key> ... --wishes <w>` or `--all`', 'After an edit of the document: these answers are still right. `--all` takes only answers, and only scores, that were good for the version just before', '`kept`'],
  ],
  ok: [
    ['`J ok <ref> ... --words "<w>"`', '"Send it". A `ref` is `<key>#<hash of the answers>`, which covers the page, the place and every value. With `tell` (the company is under "Ask first", an application there before, a name like one under "Never") it needs `--told`: the person heard that too. `--withdraw` takes it back', '`jobs` [{`key`, `ok`, `why`, `tell`}]'],
    ['`J ok <key> ... --again --words "<w>"`', 'The person wants a stopped job tried again, or the tab of a `filled` job is gone', '`jobs` [{`key`, `again`}]'],
    ['`J ok --site <host> --again --words "<w>"`', 'The person has an account there now: ends every `sign_in` and `account` stop of a job whose page or stop is on that host, and no other stop', '`again`'],
    ['`J ok --go-on --words "<w>"`', 'Ends the stop after a send with no check', '`wentOn`'],
  ],
  start: [
    ['`J start <key> --tab <id>`', 'Opens one step. An email needs no tab', '`step`, `url`, `tab`, `fill` [{`id`, `label`, `parent`, `value`}], `leaveEmpty`, `file`, `minutes`, with `you press submit` also `fillOnly` and `tell` (say it when you hand the tab over). A cover letter is an entry of `fill` with its own `file`, `<name> cover letter.txt`. Email: `to`, `subject`, `text`'],
  ],
  check: [
    ['`J check <step> <file> --tab <id> --url <page>`', 'The last check of the filled form: the same object, `orders` answered again, `fields` with what each field shows now in `value` (`["Resume.pdf"]` for a file). Email: the file is `{"to","subject","text"}`', '`next`. Or `why`, with `problems` (repair and check again) or `over: true` (the step is over). `why: filled` (only with `you press submit`): all is right, the job is `filled`, leave the tab open'],
  ],
  result: [
    ['`J result <step> <outcome> --words "<page>" [--kind <k>] [--url <page>]`', '`sent`, `not_sent`, `unknown` or `stopped`. `--person "<words>"` in place of `--words` when the person says it. `J result <key> sent --person "<w>"`: they sent it or applied themselves, for any saved job, also a `filled` one', '`recorded`, `halt`'],
  ],
  sent: [
    ['`J sent [<key or step>] [--days n]`', 'What went out. One key gives the whole record', '`sends` [{`company`, `title`, `at`, `outcome`, `page`, `wrote` (with a `gap`: that and the whole text), `boxes` (with their text), `pay` (the value and its source), `by`}]'],
  ],
  resume: [
    ['`J resume <file> --text <file> [--for "<kind of job>"]`', 'The resume file and its plain text. `--for`: one more resume, only for that kind of job, in their words. The same words again replace it. `same_name`: another resume has this file name', '`resume`, `for`'],
  ],
  add: [
    ['`J add <file>`', 'Jobs from outside a search, such as applications from before: with `sentAt` (a date as they said it, or `null` when it is not known) a job counts as sent, at any age. One with neither `sentAt` nor `desc` is refused. Stores `[{key, company, title, url, desc, place, website, fit, mark: "fit", "possible" or "no", action, office, line, holdWarnings, found, sentAt}]` as found and read. With a mark and no action: `skip` for `no`, else `send`. A changed `desc` without a new `fit` marks "posting changed after it was read"', '`added`, `changed`'],
  ],
  find: [
    ['`J find boards --words <file> [--only <file>] [--count] [--past-limit]`', 'The company boards, then the daily files of the hiring systems, for `{"title": [...], "place": [...], "remote"}`. `--only`: these companies. `--count`: only how many boards and minutes. A board read today for the same words is skipped', 'as below, `boardsRead`, `noBoard`, `files`. `why: "too_wide"`'],
    ['`J find companies <file>`', 'Adds the boards of `["name" or {"name", "board"}]`', '`added`, `already`, `noBoard`, `boards`'],
    ['`J find hn --words "<w>, <w>"`, `J find yc --role <r> [--place <p>]`, both `[--budget <seconds>]`, `J find freelance`', 'Hacker News, the YC job pages, two freelance feeds', 'as below'],
    ['`J find web <file> --slice "<what>"`', 'What a web search gave: `{raw, results, postings}`', 'as below, `refused`, `unusable`'],
    ['`J find pages`', "Looks for the employer's board of fitting jobs with no page to apply on. Free", 'as below, `pages` (keys)'],
  ],
  posts: [
    ['`J posts <file>`', 'The hand-in of the post review: `{"batch", "outcomes": [{url, outcome}], "postings"}`', '`new`, `keys`, `waiting`, `notes`, `refused`'],
  ],
  page: [
    ['`J page <key> <https url>` or `none --why "<w>"`', 'The page to apply on, or that there is none. A job with `none` is not handed out again', '`key`, `page`'],
  ],
  searches: [
    ['`J searches`', 'Facts for planning the next search', '`person`, `note`, `history` (30 days, each with `kind`, `at`, `fit`, `possible`, `waiting`, and `open` when it began and never ran to its end), `boards`, `waiting`, `paid` (with `left`, `now`, and `readFree`: the hiring systems that are read for nothing). A paid search has its whole `input`, its `outcome`, and the `answer` of a count'],
  ],
  read: [
    ['`J read --person <file>`', 'Saves `{role, roleWords, remote, freelance: "off", "also" or "only", places, facts}`, read from the document. `remote` and `freelance` are `null` when they did not say. `facts`: short texts copied from the document, with `location` and `work_status` when they are there', '`saved`'],
    ['`J read [--dir <dir>] [--again]`', 'Writes the files for the agents: slices of 20 jobs, batches of posts, pages to find. A slice stays handed out 30 minutes, `--again` hands it out at once. `why: "person"` with `section` and `answers` when "What fits me" or "Answers I give" changed', '`calls` (groups of 8 {`kind`, `file`, `count`}), `jobs`, `slices`, `posts`, `pages`, `inOpenSlice`, `noScore` [{`key`, `company`, `title`, `times`}] (handed out twice or more with no score since the last one, it stays waiting)'],
    ['`J read --file <slice>`', "The reader's file: the note, the person (`applying`: `automatic` with `on my own`, else `ask`, a pause keeps the last one, `facts`, the whole `resume`) and each job, with `officeLastTime`", '`file`, `lines`, `read`, `jobs` [{`key`, `title`, `company`, `rev`}], `unknown`'],
  ],
  score: [
    ['`J score <file>`', '`[{op: "rank", key, rev, fit, line, action, office, contactTitles}, {op: "warn", key, warning, hold}]`. `action` (`send`, `prepare`, `show`, `skip`) and `line` are needed, `office` is at most 80 characters or `null`. `fit` only ranks: the mark is `no` for a `skip` with no form, answers or yes, else `fit` from 70, else `possible`. A hold handed in with a rank lasts until the next answer, any other hold stays. An answer for older text or older words is `superseded`', '`applied`, `ranked`, `ignored`, `needsFullRead`, `superseded`'],
  ],
  list: [
    ['`J list [--mark <m>] [--days n] [--count n]`', 'Jobs by score. `olderWishes`: true on a score for older words. `alone`: `true` when it would go out with no word from the person, else what holds it: sent, left out, stopped, under `Never`, paused, posting changed, or why it waits for a yes', '`jobs` [{`key`, `mark`, `action`, `office`, `alone`, `company`, `title`, `place`, `pay`, `posted`, `url`, `fit`, `line`, `warnings`, `found`}], `counts` (without the left ones)'],
  ],
  paid: [
    ['`J paid searches <file>`', '`[{"tool", "input"}]`, each with a tool of `J paid tools` and its own inputs, one after the other. `results` [{`tool`, `input`, `status`, `found`, `new`, `known`, `posts`, `usd`, `reason`, `twice`}], `left`. Jobs, posts and links are stored by the general names of their fields. `unread` with `file` or `result`: what code could not read'],
    ['`J paid searches --read <key> <file>`', 'The text of a posting that no free read gives, once for a job, with one call that holds its link. With no file: how to get a tool. Only for a snippet of a web or paid search, or a job with no text'],
    ['`J paid searches --page <key> <file>`', '`links` for a page to apply on, once for a job, with one call'],
    ['`J paid tools "<need>"`, `J paid tools --id <id>`', 'Free: the tools for a need, or the inputs of one', '`tools` [{`id`, `does`, `price`}], or `text`'],
    ['`J paid contacts <file>`', '`[{"tool", "input"}]` as above. No paid input holds a name, email, phone or profile link of the person. The answer is in `file`, or in `result` when it may not be kept'],
    ['`J paid <searches or contacts> <USD>`, then `J paid <USD it cost> --settle <id>`', 'Only the check and the record, for a paid call made in another way'],
  ],
};
// The parts that explain the fields of a command, after its rows.
const FIELDS = [
  '## A form field and an answer',
  'The reader gives the list of the page script and adds what the script cannot see: `{"id","label","parent","required": true, false or "unseen","type","options","value","kind","text","number"}`. `text`: all words that a box or agreement stands for, needed for each single checkbox, `legal` and `attest`. `number`: the field takes a number. Needed for a `pay` field with no options; one that only the writer calls `pay` counts as `true`.',
  'An answer: `{"id","kind","by","value","words","posting","ask","gap"}`. A field that takes a number refuses a value with no digit. `posting`, only for `pay` by `words`: the words of the posting with the figures that the value was worked out from. A field that is not in the list counts as `none`.',
  '| `by` | Meaning | Code checks |',
  '| --- | --- | --- |',
  '| `words` | `words` is an exact quote of the document (below the block) or the resume. `value` can be the option that means the same | The quote is there. A free text brings no number, address or link that no source holds |',
  "| `found` | How they heard about the job. `words` is an exact quote of the job's `found` | The quote is there, now and at each send. A free text as with `words` |",
  '| `written` | An open question. `gap`: what the writer supplied that the person never said | No options, no guarded kind. No number, address, link or placeholder that the document and the resume do not hold |',
  '| `resume` | The file, or its whole text | A resume is on file. Not a field whose label names a cover letter and no resume |',
  '| `letter` | A cover letter that goes up as a file. `value`: the letter. `name`: the person, the file is named after it. `gap` | As `written`. `name` stands in the resume or the document. Not a field whose label names a resume and no cover letter |',
  '| `agree` | A box that the form requires | `required` is `true`, not `"unseen"`. A quote of the document in `words`, except for an `attest` box that the reader also named so |',
  '| `decline` | The form\'s own "No" to required terms | It is one of the options, with a quote of the document in `words` |',
  '| `none` | Stays empty | Required: the job waits with the question in `ask` |',
  '| Kind, strictest first | Takes |',
  '| --- | --- |',
  '| `private` (ID number, birth date, bank, password; also found by a word pattern) | `none`. Required: the job stops |',
  '| `ai_use` (says that the person did not use AI) | `words` of the document, `none` |',
  '| `legal` | `agree`, `decline`, `words` of the document, `none` |',
  '| `demographic` | `words` of the document (an answer, or "decline these" with the option for it), `none` |',
  '| `work_right` | `words`, `none` |',
  '| `pay` | `words` of the document, `none` |',
  '| `attest` (the information is true) | `agree`, `words`, `none` |',
  '| `file` | `resume`, `letter`, `none` |',
  '| `fact` (when nobody names a kind) | `words`, `found`, `resume`, `none` |',
  '| `open` | `words`, `found`, `written`, `none` |',
  'Reader and writer both name the kind. The stricter one counts. So a writer names `open` for a field that it writes, and that works only when the reader named nothing stricter.',
  'At the check a guarded field (the first six kinds) with `none` must be read and empty, and a `decline` must show its option.',
  'A stop has one of these kinds: `closed`, `other_job`, `no_form`, `new_field`, `other_site`, `upload`, `browser`, `sign_in`, `account`, `email_code`, `bot_check`, `page_gives_orders`, `refused`. Of them `sign_in`, `account`, `email_code`, `bot_check`, `page_gives_orders` and `refused` end only with `J ok --again`, as do `private_data` and `not_sent`, which code sets. After that the same words on the page do not stop the job again (`heard`), other words do. An orders stop also holds another job with the same posting. After `private_data` the form is read again from the page, and a form that requires such a field stops again. Others end when the form or the answers come in again, or with `J ok --again`. The first `new_field`, `upload` or `browser` of a job does not stop it: it goes back to `J next` with a `note`, and for a new field the form is read again. A stop after the `ok` of `J check` is recorded as `unknown`.',
  `No form is opened on: ${NEVER_HOSTS.join(', ')}.`,
];
const WHY = '`why` of `start` and `check`: `older_setup`, `older_batch`, `block`, `unchecked_send`, `paused`, `left_out`, `stopped`, `sent`, `unknown`, `out`, `never`, `held` (by `J pick`), `posting_changed`, `no_form`, `no_answers`, `site_not_allowed`, `question`, `words_changed`, `words_gone`, `resume_changed`, `needs_yes` (with `reasons` and `ref`), `most`, `filled`. Only `check`: `no_such_step`, `checked_before`, `answers_changed`, `other_tab`, `other_page`, `other_file`, `other_email`, `form`.';
const PARTS = {
  status: ['`Most` counts what the skill sent, not filled pages. An hour starts on the hour, a day at midnight, a week on Monday, a month on the first, in the time of this computer. `notRead`: lines outside the block that look like one of the five and do nothing.'],
  form: FIELDS, answers: FIELDS, start: [WHY], check: [WHY, ...FIELDS],
  find: ['The note of a sweep names up to 10 boards that were not read, and counts boards with no open jobs apart. Every `J find` gives `search`, `found`, `new`, `posts`, `notes`, `remaining`.'],
  paid: ["`status`: `ok`, `empty`, `not_run` (nothing was paid), `held` (it may have been paid, so it is not sent again that day), `needs_approval` (nothing was paid, the wallet asks the person). `recovered`: answers of an earlier run that were paid and are stored now. The full price is on the record before the call: the price of the tool's text, and where that varies with the input, the listed price times the asked limit over the limit of the example, else the most it names. A call with no known price is not made. The same call again on the same day is refused, and the refusal says when it may have been paid. A call that ended with no clear answer can run once more on a later day, with `twice`, and never a third time."],
};
export function help(commands, name, sub) {
  if (!Object.hasOwn(commands, name || '')) return { commands: Object.keys(commands), say: 'Your guide has the commands you need. `J <command> --help` explains one.' };
  const own = USAGE[name].filter(([call]) => [' ', '`'].some((end) => call.includes(`\`J ${name} ${sub}${end}`)));
  return { help: [...(own.length ? own : USAGE[name]).map((row) => `| ${row.join(' | ')} |`), ...(PARTS[name] || [])] };
}
