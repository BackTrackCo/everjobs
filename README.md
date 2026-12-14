# everjobs

everjobs runs your job search inside Claude Code. Give it your resume once. On a schedule you choose, every day by default, it finds jobs and the people hiring for them, tells you which jobs fit and why, prepares your answers, and applies on the employer's own site through Claude in Chrome.

**By default, it submits nothing without your yes for that job.** Auto apply is opt-in.

## Install

You need Claude Code and Node 20 or later.

```sh
claude plugin install everjobs --marketplace BackTrackCo/eververb
```

Or, in a Claude Code session: `/plugin install everjobs --marketplace BackTrackCo/eververb`.

Start a new session and run `/everjobs-start` (or `/everjobs:everjobs-start` if another command already uses that name). Share your resume as a file, a link or text. everjobs shows you a plan based on your resume, asks a few short questions, then runs the first search and report in the same session.

## What it does

- **Finds jobs** on your schedule, from the sources below.
- **Checks fit:** it marks each job fit, possible or no based on your resume and note, and says why.
- **Applies** on the employer's own site, in the mode you pick.
- **Finds people to contact:** hiring managers or team leads for jobs that fit, and authors of hiring posts. It drafts short X DMs and LinkedIn notes for you to send, and intro emails.
- **Helps with referrals:** it asks which companies you can get a referral at and drafts the request for you to send.
- **Finds events** (if you turn it on): meetups, talks, hackathons and recruiting events your target companies host, sponsor or speak at in the next 60 days, near you or online. It never registers for you.
- **Tracks applications** and asks what happened 14 days after you apply.

| | Free | With Tenjin (optional, paid per search) |
| --- | --- | --- |
| Jobs | Boards of companies you watch (Greenhouse, Lever, Ashby), public company boards, Hacker News "Who is hiring?", Y Combinator jobs, web search | Also LinkedIn, Indeed and other job boards, and hiring posts on X |
| People | Team pages, talks, blog posts, profile links | Also a people search by job title and city |
| Events | Public event pages | Also the web, and posts on X and LinkedIn |
| Writing | Claude Opus drafts answers, cover letters in text fields and outreach | Tenjin’s writer does the same work, leaving more of your Claude plan available |

To watch a company, ask for it by name or careers link. Paid searches stay within your spend limits. everjobs runs while Claude Code is open and your computer is awake. If it was closed, the search runs when you come back and send a message.

## How writing works

Both writers start with your resume and saved project details. When you explain what you did on a project, everjobs automatically adds that detail to the project for future applications. You can ask to see, correct or forget it. Say “just for this application” to keep a clarification out of your reusable profile. Keep confidential details out.

If a form asks how you checked a report, for example, everjobs can ask just that question. Your reply helps the writer draft the complete answer for that job. You can also point out a project the writer missed while reviewing a draft.

- A cover letter connects one example to a specific task in the posting. An application answer goes straight to the question. An intro email gives the recipient a reason to reply.
- For a resume upload, everjobs uses the file you chose. It can tailor text when a form asks you to paste it.
- A draft you approve belongs to that job, even if another company asks the same question. You can still reuse facts you supplied yourself.
- You can preview excerpts from your own writing and choose whether to share them. For example, give an email for outreach and a blog post for longer answers. Without examples the writer follows five short defaults and any rules you set. You can remove any default.

Check claims such as why you made a decision or how much a project helped. The checks catch some unsupported numbers and copied passages, but cannot verify every claim.

## How you apply

Pick a mode at setup ("Change something" in the plan), or ask to change it later.

- **Ask me each time (default):** you see the prepared answers, then it fills and submits after your yes.
- **Auto apply:** after your consent and a dry run, it submits on its own, only for jobs that match your rules, score 90 or more and are marked fit. New answers can wait for your yes. **Fully auto apply** also sends new answers unseen and agrees to privacy notices and terms for you, arbitration included.
- **Fill only, I submit:** it fills the form and you press submit.
- **Just open the pages:** it prepares the answers and opens the page, and you apply.

It never applies on job sites such as LinkedIn or Indeed, because their terms ban automated use. It applies on the employer's own site, or lists the job for you when it cannot find the employer's posting. It never hides that it is automation, never creates an account, and hands you any CAPTCHA, login or bot check.

Changes to your consents or writing approvals show up in your next report and as a notification (unless you turned notifications off), so you can spot one you did not make.

The plugin ships no hooks. It changes one Claude Code setting, auto-update for the eververb catalog, and only after your yes. Full rules: [`SKILL.md`](skills/everjobs-start/SKILL.md).

## Where your data goes

- Your resume, profile, rules, saved answers and application records stay in `~/.tenjin-skills/` on your computer. Plugin updates leave them as they are.
- Searches send search terms, companies and location. Tenjin, if you use it, also receives LinkedIn links, past employers and candidate profiles. If Tenjin is ready and your resume is a LinkedIn link, Tenjin reads it without asking first.
- Writing sends the relevant job and contact information, your resume text, profile facts (including saved project details), answers and writing rules to Claude Opus or, with paid writing enabled, Tenjin’s writer. Claude Opus can also take over if the paid call fails.
- Samples saved under the old summary system stay private until you approve excerpts. Each writing request can include up to 200 actual words from the examples you review, including in unattended runs. Editing a sample requires a new review. Ask to stop sharing or remove your samples at any time.
- Each application sends what the form asks for to that employer.
- Intro emails go from your Gmail, and only to an address published in the hiring post. By default, you see each batch and tick the ones to send. You can let it send them without asking, within your rules.
- With Remote Control on, Anthropic stores the session transcript to sync your devices.

## Update and uninstall

After the first report, everjobs asks once to turn on updates (if you moved from the old skill, at your next start), and a no is final. You can turn them on later in `/plugin`, on the Marketplaces tab, under eververb. To update by hand, run `claude plugin update everjobs@eververb` and start a new session.

To uninstall, run `claude plugin uninstall everjobs@eververb`. To remove the catalog too, run `claude plugin marketplace remove eververb`, which also uninstalls every plugin from it. If the catalog comes back at the next start, remove its `extraKnownMarketplaces` entry for eververb from your settings file.

MIT License. To work on everjobs, see [CONTRIBUTING.md](CONTRIBUTING.md).
