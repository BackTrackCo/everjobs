# everjobs

everjobs runs your job search inside Claude Code. Give it your resume once. On a schedule you choose, every day by default, it finds new jobs, tells you which ones fit and why, prepares your answers, and applies on the employer's own site through Claude in Chrome.

**By default, it submits nothing without your yes for that job.** Auto apply is opt-in.

## Install

You need Claude Code and Node 20 or later.

```sh
claude plugin install everjobs --marketplace BackTrackCo/eververb
```

Or, in a Claude Code session: `/plugin install everjobs --marketplace BackTrackCo/eververb`.

Start a new session and run `/everjobs-start` (or `/everjobs:everjobs-start` if another command already uses that name). Share your resume as a file, a link or text. everjobs shows one plan read from your resume, asks a few short questions, then runs the first search and report in the same session.

## How it works

- **Free sources:** the Greenhouse, Lever and Ashby boards of companies you watch, Hacker News "Who is hiring?" and Y Combinator job pages. Ask it to watch a company by name or careers link.
- **More sources with Tenjin (optional):** job listings, other job sites, and X and LinkedIn posts, paid per search within your spend limits.
- **Review:** it marks each job fit, possible or no against your resume and your note, and says why.
- **When it runs:** while Claude Code is open and your computer is awake. If it was closed, the search runs when you come back and send a message.

## How you apply

Pick a mode at setup ("Change something" in the plan), or ask to change it later.

- **Ask me each time (default):** you see the prepared answers, then it fills and submits after your yes.
- **Auto apply:** it submits on its own, only for jobs that match your rules, score 90 or more and are marked fit, after your consent and a dry run. New answers can wait for your yes. **Fully auto apply** also sends new answers unseen and agrees to privacy notices and terms for you, arbitration included.
- **Fill only, I submit:** it fills the form and you press submit.
- **Just open the pages:** it prepares the answers and opens the page, and you apply.

It never applies on job sites such as LinkedIn or Indeed, because their terms ban automated use. It applies on the employer's own site, or lists the job for you when it cannot find the employer's posting. It never hides that it is automation, never creates an account, and hands you any CAPTCHA, login or bot check.

The plugin ships no hooks. It changes one Claude Code setting, auto-update for the eververb catalog, and only after your yes. Full rules: [`SKILL.md`](skills/everjobs-start/SKILL.md).

## Where your data goes

- Your resume, profile, rules, saved answers and application records stay in `~/.tenjin-skills/` on your computer. Plugin updates leave them as they are.
- Searches send search terms, companies and location. With Tenjin, the router also receives LinkedIn links, past employers and candidate profiles. If Tenjin is ready and your resume is a LinkedIn link, the router reads it without asking first.
- To write answers, your resume, the job text, your answers and your writing rules go to a Claude Opus subagent, or to Tenjin's writer if you turn on paid writing.
- Each application sends what the form asks for to that employer.
- With Remote Control on, Anthropic stores the session transcript to sync your devices.

## Update and uninstall

After the first report, everjobs asks once to turn on updates (if you moved from the old skill, at your next start), and a no is final. You can turn them on later in `/plugin`, on the Marketplaces tab, under eververb. To update by hand, run `claude plugin update everjobs@eververb` and start a new session.

To uninstall, run `claude plugin uninstall everjobs@eververb`. To remove the catalog too, run `claude plugin marketplace remove eververb`, which also uninstalls every plugin from it. If the catalog comes back at the next start, remove its `extraKnownMarketplaces` entry for eververb from your settings file.

MIT License. To work on everjobs, see [CONTRIBUTING.md](CONTRIBUTING.md).
