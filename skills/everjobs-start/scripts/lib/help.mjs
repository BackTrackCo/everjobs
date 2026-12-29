// What each command takes, does and prints: the text of `J <command> --help`, and of the refusal of a wrong call.
import { NEVER_HOSTS } from './sites.mjs';

// The options that each command takes, and no other. A "=" marks one that takes a value.
export const OPTIONS = {
  resume: 'text= for=', leave: 'why= back', form: 'url= email= stop= words= place=', answers: 'wishes= place= show-first= resume=', same: 'wishes= all',
  show: 'to-write', ok: 'words= go-on site= again withdraw told other-company', start: 'tab=', check: 'tab= url= no-file=', result: 'words= kind= url= person=', sent: 'days=',
  'find boards': 'words= only= count past-limit', 'find hn': 'words= budget=', 'find yc': 'role= place= budget=', 'find web': 'slice=',
  older: 'done told=', page: 'why=', read: 'person= dir= again file=', list: 'stage= mark= days=',
};

// One row for each way to call a command: the call, what it does, what it prints beside `ok`.
const USAGE = {
  status: [
    ['`J status`', 'How code reads the block, and all facts', '`now`, `document`, `template` (no document yet), `documentBefore` (the copy before the last edit), `block` {`send`, `most`, `paid`, `never`, `askFirst`, `firstList` (only while the pick waits), `showFirst`} or the error, `sent` {`today`, `week`, `all`}, `halt`, `older`: `write` (a moved setup whose document is not checked yet), `notes` [{`id`, `at`, `counts`, `tell` (what changed for the person, to be said), `ask` (a question for the same reply), `why`, `toWrite`, `notMoved`}] (after a move from an earlier version, until `J older --told`), `oldCopy` (folders of that version that are still installed), `jobs` (count by stage; a job that no form would be written for waits for no work), `found` {`fit`, `possible`, `no`, `unread`, `olderWishes`, `posts`, `noPage`}, `unread` (jobs that wait for `J read`; `found.unread` is those with no score yet), `postingChanged`, `questions` [{`ask`, `label`, `kind`, `options`, `jobs`}, with all legal terms in one entry with `labels`, each with its text], `ready` [{job, `ref`, `boxes`, `tell`}], `agreedToday` (what was agreed to or declined, with its text), `filled` [{job, `page`, `tab`, `at`, `tell`, `add` [{`label`, `file`}] with `noFile` (the file is still to add, and why)}] (waits in its tab for the person), `out`, `unknown`, `stopped` (a closed job is in it only when the person picked it or was asked about it, with `asked`), `resume`, `resumes` [{`name`, `for`, `text`}] (more than one), `tools`'],
  ],
  older: [
    ['`J older`', 'After a move: the settings of the earlier setup as plain data, read from its folder each time. `widest` is the stricter of what the move kept and what the folder says now', '`widest` {`send`, `alone` (what went out alone before, as the person hears it), `showFirst` and `limits` (what the document has to say when `Send` is `on my own`), `most`, `paid` {`on`: what they pay for}, `never`, `askFirst`, `why`, `pick` (their pick from the first list still waits)} or `null` once checked, `profile`, `rules`, `lessons`, `note`, `answers` [{`q`, `answer`, `how`, `perJob`, `company`, `firstOption`}], `writing` (files), `contacts`, `events`, `leads` (hiring posts with your draft of a message: `key`, `status`, `draft`), `counts`, `toWrite` (contacts and events that you write into `tools/people.md`), `notMoved`, `resume`: `missing`, `document`'],
    ['`J older --done`', 'Checks the document against `widest`', '`note`. Or `why`: `wider` (`say`: each line that allows more), `block`, `no_document`'],
    ['`J older --told <id>`', 'The last command before the reply in which the person hears the note. It closes the note', '`told`, `note`: what to tell them'],
  ],
  show: [
    ['`J show <key> ... [--to-write]`', 'Posting, form, answers of jobs. `J ok` takes a yes only for answers that this printed at least 5 seconds before. With `--to-write`, for the writer, it does not count as that. One call prints up to 28,000 bytes: `notPrinted` has the other jobs. For one long job `optionsCut` counts the options that a list left out, and `descCut` marks a posting that was cut. When it is still longer, it counts for no yes', '`document`, `wishes`, `resume` (its text), `resumeFile` (the name of the file that goes up), `resumes`, `jobs` [{`desc`, `form`, `answers`, `ref`, `upload` (the resume file that goes up), `sendIt`, ...}]'],
  ],
  leave: [
    ['`J leave <key> ... --why "<w>"` or `--back`', 'Takes jobs out, or back in. Also stops a form in work at its check', '`left` or `back`'],
  ],
  form: [
    ['`J form <key> <file> --url <page> [--place "<p>"]`', 'What the reader saw: `{"orders": "yes" or "no", "quote", "fields": [...]}`. `orders`: does the page tell an AI what to do. With `yes` the job stops (`page_gives_orders`), and `fields` can be missing', '`fields`, `next`, and `labels` for the lists that a look in the job data left with no options. `why: "not_wanted"`, also with `--email`: nobody read the job, or its action is not `send` or `prepare`, and the person did not pick it (`J pick` with `asked`). `why: "first_pick"`: it waits for the pick from the first list'],
    ['`J form <key> --email <address>`', 'An email job. The address must stand in the stored post. Its fields are `subject` and `text`', 'the same'],
    ['`J form <key> --stop <kind> --words "<w>" [--url <page>]`', 'The form cannot be read or used', '`stopped`'],
  ],
  answers: [
    ['`J answers <key> <file> --wishes <w> [--place "<p>"] [--show-first "<quote>"] [--resume "<name>"]`', 'The writer\'s answers, all fields in one list. `--resume`: one of `resumes`, in place of the main one, for the file and for the quotes. `--wishes` is the value that `J show` gave. `--show-first` holds this job for a "send it", with words of the document.', '`ref`, `next`: `fill`, `yes`, `question` or a reason, `waits`. `changedSinceYes`: the questions whose answers are not the ones they said yes to before the update. Or `why: "refused"` with `bad` [{`id`, `label`, `problem`}], and nothing is saved. `why: "read_again"`: the writer found an agreement whose text the reader did not give, so the form is read again'],
  ],
  same: [
    ['`J same <key> ... --wishes <w>` or `--all`', 'After an edit of the document: these answers are still right. `--all` takes only answers, and only scores, that were good for the version just before', '`kept`'],
  ],
  ok: [
    ['`J ok <ref> ... --words "<w>"`', '"Send it". A `ref` is `<key>#<hash of the answers>`, which covers the page, the place and every value. With `tell` (the company is under "Ask first", an application there before, a name like one under "Never") it needs `--told`: the person heard that too. `--other-company`: they say this company is another one than the one on the line, and it is not asked for again. `--withdraw` takes it back', '`jobs` [{`key`, `ok`, `why`, `tell`}]'],
    ['`J ok <key> ... --again --words "<w>"`', 'The person wants a stopped job tried again, or the tab of a `filled` job is gone', '`jobs` [{`key`, `again`}]'],
    ['`J ok --site <host> --again --words "<w>"`', 'The person has an account there now: ends every `sign_in` and `account` stop of a job whose page or stop is on that host, and no other stop', '`again`'],
    ['`J ok --go-on --words "<w>"`', 'Ends the stop after a send with no check', '`wentOn`'],
  ],
  start: [
    ['`J start <key> --tab <id>`', 'Opens one step. An email needs no tab', '`step`, `url`, `tab`, `fill` [{`id`, `label`, `parent`, `optional`, `value`}], `leaveEmpty` [{`id`, `label`, `parent`}], `file`, `minutes`, in the tab of a pass that ended with `more_fields` also `onPage` (what that pass left there, not in `fill`), with `you press submit` also `fillOnly` and `tell` (say it when you hand the tab over). A cover letter is an entry of `fill` with its own `file`, `<name> cover letter.txt`. Email: `to`, `subject`, `text`'],
  ],
  check: [
    ['`J check <step> <file> --tab <id> --url <page> [--no-file "<what happened>"]`', 'The last check of the filled form: the same object, `orders` answered again, `fields` with what each field shows now in `value` (`["Resume.pdf"]` for a file). `notOffered` beside an empty `value` of an optional list: what the list offers, as the answer is not in it. `J sent` and `J status` then give it as `leftEmpty`. Email: the file is `{"to","subject","text"}`', '`next`. Or `why`, with `problems` (repair and check again) or `over: true` (the step is over). `why: more_fields`: the form shows required fields (`labels`) that it did not have before. The step is over, the job goes to the writer for these (`added` in its form), and then back to its `tab`. Once for a job. `why: file`: all is right but a file that is not there. `why: filled` (only with `you press submit`): all is right, the job is `filled`, leave the tab open. With `--no-file` also when only the file is missing: `add` names its fields, and the person adds it'],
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
    ['`J find boards --words <file> [--only <file>] [--count] [--past-limit]`', 'The company boards for `{"title": [...], "place": [...], "remote"}`. `--only`: these companies. `--count`: only how many boards and minutes. `leftOut`: what the words left out of the daily board lists, as counts and the most frequent titles and places. A board read today for the same words is skipped', 'as below, `boardsRead`, `noBoard`. `why: "too_wide"`'],
    ['`J find companies <file>`', 'Adds the boards of `["name" or {"name", "board"}]`', '`added`, `already`, `noBoard`, `boards`'],
    ['`J find hn --words "<w>, <w>"`, `J find yc --role <r> [--place <p>]`, both `[--budget <seconds>]`, `J find freelance`', 'Hacker News, the YC job pages, two freelance feeds', 'as below'],
    ['`J find web <file> --slice "<what>"`', 'What a web search or a bought answer gave: `{raw, results, postings}`. A slice that begins with `paid` is refused when it holds the name, email, phone or profile link of the person', 'as below, `refused`, `unusable`'],
    ['`J find pages`', "Looks for the employer's board of fitting jobs with no page to apply on. Free", 'as below, `pages` (keys)'],
  ],
  posts: [
    ['`J posts <file>`', 'The hand-in of the post review: `{"batch", "outcomes": [{url, outcome}], "postings"}`', '`new`, `keys`, `waiting`, `notes`, `refused`'],
  ],
  paid: [
    ['`J paid <file>`', 'Before a paid call: looks whether its input holds the name, email, phone or profile link of the person. The file is the whole input as JSON. It pays nothing, and it checks no price', '`clear`. Or `why`: `own_data`'],
  ],
  page: [
    ['`J page <key> <https url>` or `none --why "<w>"`', 'The page to apply on, or that there is none. A job with `none` is not handed out again', '`key`, `page`'],
  ],
  wake: [
    ['`J wake <pace>`', 'Ends when the next search is due at this pace, at the earliest after 15 minutes. Run it with `run_in_background: true`. `<pace>`: `daily`, `twice_daily`, `weekly`, `every_<n>m`, `<n>h` or `<n>d`', '`due`, `say`'],
  ],
  searches: [
    ['`J searches`', 'Facts for planning the next search', '`tell` (before the first search: the reply that ends the turn in which it starts, with the brackets filled in), `person`, `note`, `history` (30 days, each with `kind`, `at`, `fit`, `possible`, `waiting`, and `open` when it began and never ran to its end), `boards`, `waiting`, `now`, `paid` (the words of the line, or `null`), `readFree`: the hiring systems that are read for nothing'],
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
    ['`J list [--stage <s>] [--mark <m>] [--days n]`', 'Every job, one line each by score, with its stage before the key: `can go`, `in work`, `not read yet` or what else is in the way. It hands out nothing. With an option: only those of a stage, mark (`fit`, `possible`, `no`) or days since found', '`jobs` (lines of score, company, title, place, pay, the reader\'s line, warnings, the stage, and last the key), `more` (lines that did not fit; those that can go and those in work fit first), `send`, `room` (places left, only with a number), `unread` {`jobs`, `posts`} (what still waits for `J read`), `waiting` (count by stage or reason of the jobs that cannot go), `held` {`count`, `jobs`: the ten best, each with its reason, not repeated in `jobs`}, `closed` [{`key`, `company`, `title`, `why`}]: the closed jobs, which are not in `jobs`, with `back`: how to keep one'],
    ['`J list <key> ...`', 'These jobs in full. `alone`: `true` when it would go out with no word from the person, else what holds it', '`jobs` [{`key`, `mark`, `action`, `office`, `alone`, `olderWishes`, `company`, `title`, `place`, `pay`, `posted`, `url`, `fit`, `line`, `warnings`, `found`}]'],
  ],
  pick: [
    ['`J pick <file>`', '`{"go": [keys], "asked": [keys], "hold": {key: "<a few words>"}}`. `go`: your choice, printed as entries for the apply workflow, in this order, one for each company. A form is written for a `send` or `prepare` job, and for a job with a yes. `asked`: jobs that the person named: they go also when the read said `show` or `skip`, and a hold on them ends. `hold`: `send` jobs that do not go out until the person asks for them or their score ends. One that they asked for cannot be held', '`jobs` [{`key`, `company`, `title`, `place`, `fit`, `why`, `url`, `need`: `form`, `answers` or `fill`, `note`: what ended the last try, `email`: an email job, no form, `fillOnly`: with `you press submit`}], `later` [{`key`, `why`}], `notPrinted` (how many did not fit: pick them again), `skipped` [{`key`, `why`}], `held` (how many were stored), `send`, `room`, `unread`, `closed` [{job, `why`}] and `say`: a picked job that is closed was skipped'],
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
  '| `today` | The day of signing, beside a signature | `J start` gives the date. Not for a list |',
  '| `none` | Stays empty | Required: the job waits with the question in `ask` |',
  '| Kind, strictest first | Takes |',
  '| --- | --- |',
  '| `private` (ID number, birth date, bank, password; also found by a word pattern) | `none`. Required: the job stops |',
  '| `ai_use` (says that the person did not use AI) | `words` of the document, `none` |',
  '| `legal` | `agree`, `decline`, `words` of the document, `today`, `none` |',
  '| `demographic` | `words` of the document (an answer, or "decline these" with the option for it), `today`, `none` |',
  '| `work_right` | `words`, `none` |',
  '| `pay` | `words` of the document, `none` |',
  '| `attest` (the information is true) | `agree`, `words`, `today`, `none` |',
  '| `file` | `resume`, `letter`, `none` |',
  '| `fact` (when nobody names a kind) | `words`, `found`, `resume`, `today`, `none` |',
  '| `open` | `words`, `found`, `written`, `none` |',
  'Reader and writer both name the kind. The stricter one counts. So a writer names `open` for a field that it writes, and that works only when the reader named nothing stricter.',
  'At the check a guarded field (the first six kinds) with `none` must be read and empty, and a `decline` must show its option.',
  'A stop has one of these kinds: `closed`, `other_job`, `no_form`, `new_field`, `other_site`, `upload`, `browser`, `sign_in`, `account`, `email_code`, `bot_check`, `page_gives_orders`, `harmful_page`, `refused`. Of them `sign_in`, `account`, `email_code`, `bot_check`, `page_gives_orders`, `harmful_page` and `refused` end only with `J ok --again`, as do `private_data` and `not_sent`, which code sets. After that the same words on the page do not stop the job again (`heard`), other words do. An orders stop also holds another job with the same posting. After `private_data` the form is read again from the page, and a form that requires such a field stops again. `closed`, from a page or from a board that no longer lists the job, ends with `J ok --again` or when the board lists the job again. Others end when the form or the answers come in again, or with `J ok --again`. The first `new_field`, `upload` or `browser` of a job does not stop it: it goes back to `J list`, and its `J pick` entry has a `note`, and for a new field the form is read again. A stop after the `ok` of `J check` is recorded as `unknown`, but a `bot_check` with its words as `not_sent`: the form waits in its tab.',
  `No form is opened on: ${NEVER_HOSTS.join(', ')}.`,
];
const WHY = '`why` of `start` and `check`: `older_setup`, `older_batch`, `block`, `unchecked_send`, `paused`, `left_out`, `stopped`, `sent`, `unknown`, `out`, `never`, `held` (by `J pick`), `referral`, `first_pick`, `you_apply`, `posting_changed`, `no_form`, `no_answers`, `site_not_allowed`, `question`, `words_changed`, `words_gone`, `resume_changed`, `needs_yes` (with `reasons` and `ref`), `most`, `filled`. Only `check`: `no_such_step`, `checked_before`, `answers_changed`, `other_tab`, `other_page`, `other_file`, `other_email`, `form`, `file`, `more_fields`.';
const PARTS = {
  status: ['`Most` counts what went out, also what the person reports as sent, and the forms that are filled and wait. An hour starts on the hour, a day at midnight, a week on Monday, in the time of this computer. `every <n>` hours or days counts in windows of that length, from midnight or from a Monday. `notRead`: lines outside the block that look like one of the block and do nothing. `first_pick` in `jobs`: those that wait for the pick from the first list.'],
  form: FIELDS, answers: FIELDS, start: [WHY], check: [WHY, ...FIELDS],
  find: ['The note of a sweep names up to 10 boards that were not read, and counts boards with no open jobs apart. Every `J find` gives `search`, `found`, `new`, `posts`, `notes`, `remaining`.'],
};
// Names that a session may guess, and the command that does it here.
const NEAR = { answer: 'answers', approve: 'ok', submitted: 'result', apply: 'pick', next: 'pick', told: 'older --told', search: 'searches', report: 'sent', sheet: 'show' };
export const noCommand = (name) => `There is no command ${name}.${Object.hasOwn(NEAR, name) ? ` Use \`J ${NEAR[name]}\`.` : ''}`;
export function help(commands, name, sub) {
  if (!Object.hasOwn(commands, name || '')) return { commands: Object.keys(commands), say: `${name ? `${noCommand(name)} ` : ''}Your guide has the commands you need. \`J <command> --help\` explains one.` };
  const own = USAGE[name].filter(([call]) => [' ', '`'].some((end) => call.includes(`\`J ${name} ${sub}${end}`)));
  return { help: [...(own.length ? own : USAGE[name]).map((row) => `| ${row.join(' | ')} |`), ...(PARTS[name] || [])] };
}
