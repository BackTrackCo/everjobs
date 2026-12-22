# everjobs

everjobs runs your job search inside Claude Code. Give it your resume once. On a schedule you choose, every day by default, it finds jobs and the people hiring for them, tells you which jobs fit and why, prepares your answers, and applies through Claude in Chrome on the page of the job itself, or on a page of the same job that it finds.

**By default, it submits nothing without your yes for that job.** Sending on its own is opt-in.

## Install

You need Claude Code and Node 20 or later.

```sh
claude plugin install everjobs --marketplace BackTrackCo/eververb
```

Or, in a Claude Code session: `/plugin install everjobs --marketplace BackTrackCo/eververb`.

Start a new session and run `/everjobs-start` (or `/everjobs:everjobs-start` if another command already uses that name). Drop your resume as a file, or paste the text. everjobs says what it read and asks three quick questions: where you want to work, where you need a visa, and anything else. Then it says how it can apply and how many jobs it looks for. You answer in your own words, and the first search runs in the same session. It ends with the jobs it likes most, and you pick the ones to go after: nothing is filled or sent until you pick. Jobs found later follow the way you chose to apply.

## What it does

- **Finds jobs** on your schedule, from the sources below.
- **Checks fit:** it marks each job fit, possible or no based on your resume and note, and says why.
- **Applies** on the page of the job itself or a page of the same job that it finds, in the mode you pick.
- **Finds people to contact:** hiring managers or team leads for jobs that fit, and authors of hiring posts. It drafts short X DMs and LinkedIn notes for you to send, and intro emails.
- **Helps with referrals:** it asks which companies you can get a referral at and drafts the request for you to send.
- **Finds events** (if you turn it on): meetups, talks, hackathons and recruiting events your target companies host, sponsor or speak at in the next 60 days, near you or online. It never registers for you.
- **Remembers each application it sends**, so it never sends the same job twice. It does not track what happens after.

| | Free | With Tenjin (optional, paid per search) |
| --- | --- | --- |
| Jobs | Public company boards (Greenhouse, Lever, Ashby), Hacker News "Who is hiring?", Y Combinator jobs, freelance boards when you ask for freelance work, web search | Also LinkedIn, Indeed and other job boards, hiring posts on X, and Upwork projects |
| People | Team pages, talks, blog posts, profile links | Also a people search by job title and city |
| Events | Public event pages | Also the web, and posts on X and LinkedIn |
| Writing | Claude Opus drafts answers, cover letters in text fields and outreach | Tenjin’s writer does the same work, leaving more of your Claude plan available |

To search one company's board, name it. Paid searches stay within your spend limits. everjobs runs while Claude Code is open and your computer is awake. If it was closed, the search runs when you come back and send a message.

## How writing works

Both writers use your resume and saved facts. If a required answer needs a fact they lack, everjobs asks you to supply it.

- A short cover letter shows how you would approach a task in the posting. A project story opens with the context. An intro email leads with the work and the result.
- A draft you approve belongs to that job, even if another company asks the same question. You can still reuse facts you supplied yourself.
- You can preview excerpts from your own writing and choose whether to share them. For example, give an email for outreach and a blog post for longer answers. Without examples the writer follows five short defaults and any rules you set. You can remove any default.

Check claims such as why you made a decision or how much a project helped. The checks catch some unsupported numbers and copied passages, but cannot verify every claim.

## How you apply

Say how at setup, in your own words, or ask to change it later.

- **Fill and send after your yes (default):** you see what goes out in your name, with each answer it wrote marked for you to check, then it fills and submits after your yes.
- **Send automatically:** after your yes, and after you see one filled form, it submits on its own the jobs you pick, and jobs marked fit in the places you search, as your search stands when it runs. By default it ticks the legal checkboxes on forms, and new answers wait for your yes. The pay it picks from your note goes out without one; the report shows it. It never ticks a box that says you did not use AI unless you tell it to: it asks you once. If you start with "Fill and send after your yes" and okay at least 3 applications in a row without a change, it can offer this, and those 3 count as the filled form you see first; you can say "ask me again" to go back.
- **Fill them, you press submit:** it fills the form.
- **Find the jobs:** it prepares the answers and opens the page, and you apply.

Before it sends a form, it reads the filled form back and compares every field with what you approved. A form that differs, or that it could not read back whole, is not sent. Ask what an application said to see every field it sent and where each came from. Say "pause" to stop all sending, intro emails too.

When a form requires the pay you want, it picks the answer from your note and the posting: your number, or the middle of the posted range when that is higher, and not above the range. Your own words in the note come first. The form's card shows the answer and why. It converts no currency; when yours does not match the form, it asks.

It never applies on job sites such as LinkedIn or Indeed, because their terms ban automated use. It applies on the page of the job itself or on a page of the same job that it finds, never on a site on its deny list, and it stops at a sign-in or an account. It never hides that it is automation, never creates an account, and hands you any CAPTCHA, login or bot check.

Changes to your consents or writing approvals show up in your next report and as a notification (unless you turned notifications off), so you can spot one you did not make.

The plugin ships no hooks. It changes one Claude Code setting, auto-update for the eververb catalog, and only after your yes. Full rules: [`SKILL.md`](skills/everjobs-start/SKILL.md).

## Where your data goes

- Your resume, profile, rules, saved answers and application records stay in `~/.tenjin-skills/` on your computer. Plugin updates leave them as they are.
- Searches send search terms, companies and location. Tenjin, if you use it, also receives LinkedIn links, past employers and candidate profiles. If Tenjin is ready and your resume is a LinkedIn link, Tenjin reads it without asking first.
- Writing sends the relevant job and contact information, your resume text, profile facts, answers and writing rules, and your note when a form requires the pay you want, to Claude Opus or, with paid writing enabled, Tenjin’s writer. Claude Opus can also take over if the paid call fails.
- Samples saved under the old summary system stay private until you approve excerpts. Each writing request can include up to 200 actual words from the examples you review, including in unattended runs. Editing a sample requires a new review. Ask to stop sharing or remove your samples at any time.
- Each application sends what the form asks for to that employer.
- Intro emails go from your Gmail, and only to an address published in the hiring post. By default, you see each batch and tick the ones to send. You can let it send them without asking, within your rules.
- With Remote Control on, Anthropic stores the session transcript to sync your devices.

## Update and uninstall

After the first report that follows your pick, everjobs asks once to turn on updates (if you moved from the old skill, at your next start), and a no is final. You can turn them on later in `/plugin`, on the Marketplaces tab, under eververb. To update by hand, run `claude plugin update everjobs@eververb`.

With catalog updates on, everjobs checks for a new version when the search is quiet, at most once every six hours. Setting `DISABLE_AUTOUPDATER=1` turns off both this check and Claude Code’s own automatic updates. The Claude desktop app can set it automatically.

Once a new version is installed, a running search switches to it on the next call after any open batch of applications finishes. The new version's setup work runs by itself, and what it did is in your next report in your own turn.

To uninstall, run `claude plugin uninstall everjobs@eververb`. To remove the catalog too, run `claude plugin marketplace remove eververb`, which also uninstalls every plugin from it. If the catalog comes back at the next start, remove its `extraKnownMarketplaces` entry for eververb from your settings file.

MIT License. To work on everjobs, see [CONTRIBUTING.md](CONTRIBUTING.md).
