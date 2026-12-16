# everjobs

everjobs runs your job search inside Claude Code. Give it your resume once. On a schedule you choose, every day by default, it finds jobs and the people hiring for them, tells you which jobs fit and why, prepares your answers, and applies on the employer's own site through Claude in Chrome.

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
| Writing | Claude Opus writes your answers using your writing rules | Tenjin's writer writes them instead, so you use less of your Claude plan |

To watch a company, ask for it by name or careers link. Paid searches stay within your spend limits. everjobs runs while Claude Code is open and your computer is awake. If it was closed, the search runs when you come back and send a message.

## How you apply

Say how at setup, in your own words, or ask to change it later.

- **Fill and send after your yes (default):** you see what goes out in your name, with each answer it wrote marked for you to check, then it fills and submits after your yes.
- **Send automatically:** after your yes, and after you see one filled form, it submits on its own the jobs you pick, and jobs marked fit that score 90 or more in the places you search, as your search stands when it runs. By default it ticks the legal checkboxes on forms, and new answers wait for your yes. If you start with "Fill and send after your yes" and okay at least 3 applications in a row without a change, it can offer this, and those 3 count as the filled form you see first; you can say "ask me again" to go back.
- **Fill them, you press submit:** it fills the form.
- **Find the jobs:** it prepares the answers and opens the page, and you apply.

It never applies on job sites such as LinkedIn or Indeed, because their terms ban automated use. It applies on the employer's own site, or lists the job for you when it cannot find the employer's posting. It never hides that it is automation, never creates an account, and hands you any CAPTCHA, login or bot check.

Changes to your consents or writing approvals show up in your next report and as a notification (unless you turned notifications off), so you can spot one you did not make.

The plugin ships no hooks. It changes one Claude Code setting, auto-update for the eververb catalog, and only after your yes. Full rules: [`SKILL.md`](skills/everjobs-start/SKILL.md).

## Where your data goes

- Your resume, profile, rules, saved answers and application records stay in `~/.tenjin-skills/` on your computer. Plugin updates leave them as they are.
- Searches send search terms, companies and location. Tenjin, if you use it, also receives LinkedIn links, past employers and candidate profiles. If Tenjin is ready and your resume is a LinkedIn link, Tenjin reads it without asking first.
- To write answers, your resume, the job text, your answers and your writing rules go to a Claude Opus subagent, or to Tenjin's writer if you turn on paid writing.
- Each application sends what the form asks for to that employer.
- Intro emails go from your Gmail, and only to an address published in the hiring post. By default, you see each batch and tick the ones to send. You can let it send them without asking, within your rules.
- With Remote Control on, Anthropic stores the session transcript to sync your devices.

## Update and uninstall

After the first report that follows your pick, everjobs asks once to turn on updates (if you moved from the old skill, at your next start), and a no is final. You can turn them on later in `/plugin`, on the Marketplaces tab, under eververb. To update by hand, run `claude plugin update everjobs@eververb`.

With updates on, a new version reaches a running search by itself. While the search runs, everjobs also checks for a new version every few hours, when nothing is due. Set `DISABLE_AUTOUPDATER` to turn that check off. A session that is open switches to the new version at its next call, and never in the middle of a batch of applications: a batch finishes on the version that opened it. What you approved stays as it was, and an update never widens what can be sent. The new version's setup work runs by itself, and what it did is in your next report in your own turn. If a version adds hooks or agents, everjobs says once that you need to run `/reload-plugins`, and the search keeps running on the old version until you do. When the old copy is about to be removed, it says so once too and keeps passing calls to the new version. The saved data stays readable by the version before it, so a rollback works.

To uninstall, run `claude plugin uninstall everjobs@eververb`. To remove the catalog too, run `claude plugin marketplace remove eververb`, which also uninstalls every plugin from it. If the catalog comes back at the next start, remove its `extraKnownMarketplaces` entry for eververb from your settings file.

MIT License. To work on everjobs, see [CONTRIBUTING.md](CONTRIBUTING.md).
