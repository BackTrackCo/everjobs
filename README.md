# everjobs

everjobs runs your job search inside Claude Code. Give it your resume once, and it searches for jobs on a schedule you choose, every day by default. It reviews each job against your resume and note, tells you what fits and why, and prepares your answers. It can also fill and submit applications on employers' own sites through Claude in Chrome.

**By default, everjobs submits nothing without your yes for that job.** You can opt in to auto apply and set rules for which jobs it may submit.

[![View the Job Search skill](https://img.shields.io/badge/Agent%20Skill-View%20SKILL.md-24292f?logo=github)](skills/everjobs-start/SKILL.md)

## Install

You need Claude Code and Node 20 or later on your PATH.

Install everjobs from the eververb catalog, which Claude Code calls a marketplace. The catalog repo is BackTrackCo/eververb.

From a terminal:

```sh
claude plugin install everjobs --marketplace BackTrackCo/eververb
```

Or in a Claude Code session:

```text
/plugin install everjobs --marketplace BackTrackCo/eververb
```

Start a new session and run `/everjobs-start`. If another command already uses that name, run `/everjobs:everjobs-start`.

Share your resume as a file, a link or text. everjobs will show you one plan based on your resume: the jobs to search for, how to apply, how often to search, how many jobs to find and where to apply. You answer once, it asks a few short questions, such as where you can work, and then it runs the first search and gives you a report in the same session.

## How it works

everjobs searches these sources for free:

- Public Greenhouse, Lever and Ashby boards for companies you watch.
- Hacker News "Who is hiring?".
- Public Y Combinator job pages.

The search runs while Claude Code is open and your computer is awake. If it was closed, the search runs when you come back and send a message.

Ask everjobs to watch a company by name or careers link. It will keep checking that board until you remove it. Code reads watched boards on each search without using model tokens.

You can also use Tenjin to search job listings, other job sites, and X and LinkedIn posts. Tenjin is optional and charges per search, within your spend limits.

For each job, a subagent reads the job text, your facts and your note. It marks the job fit, possible or no, and explains why. everjobs prepares answers from your profile and saved answers. It writes free-text answers using your resume, the job text and your writing rules.

## How you apply

Choose a mode during setup. Select "Change something" to change it then, or ask to change it later.

- **Ask me each time:** The default. everjobs shows you the answers it prepared, then fills and submits the application only after you say yes for that job.
- **Auto apply:** Opt in to let everjobs submit on its own. It applies only to jobs that match your rules, score 90 or more and are marked fit. You must give recorded consent and complete a dry run first. New answers can wait for your yes. If you pick Fully auto apply, it also sends answers to new questions without showing them to you, and agrees to privacy notices and terms for you, arbitration included.
- **Fill only, I submit:** everjobs fills the form. You press submit.
- **Just open the pages:** everjobs prepares the answers and opens the page. You fill and submit the application.

A subagent uses Claude in Chrome to drive your Chrome browser. It works on one job per host at a time, and only with the answers everjobs prepared for that job.

everjobs may find jobs on sites such as LinkedIn or Indeed, but it never applies on those sites because their terms ban automated use. It finds the same job on the employer's own site and applies there. When it cannot find the employer's posting, it lists the job for you to apply yourself.

## Safety

everjobs never hides that it is automation. It stops and hands the step to you when it encounters a CAPTCHA, login or bot check. It never creates an account.

The plugin ships no hooks and no agent files. Its code changes one Claude Code setting, and only after your yes: auto-update for the eververb catalog.

The code hands out a job only in an open batch and only as the employer's own posting. While a batch is open, it refuses commands that change what a submit may do, including changes to rules, consents, your profile, answers and writing approval. The browser subagent follows the other safety rules in its task; no code sees its clicks. Every consent change and writing approval appears in your next report, and in a notification unless you turned notifications off.

The full rules are in `skills/everjobs-start/SKILL.md` and its `references/` folder.

## Where your data goes

Your resume, profile, rules, saved answers and application records stay in `~/.tenjin-skills/` on your computer. Plugin updates leave them as they are.

Searches send search terms, companies and location. With Tenjin, the router also receives LinkedIn links, past employers and candidate profiles. If Tenjin is ready and you give a LinkedIn link as your resume, the router reads it without asking first.

To write answers, everjobs sends your resume, the job text, your answers and your writing rules to a Claude Opus subagent, through your Claude model provider. If you turn on paid writing with Tenjin, they go to Tenjin's writer instead. Each application sends what the form asks for to that employer.

If you use Remote Control, Anthropic stores the session transcript on its servers to sync your devices.

## Update

After the first report, `/everjobs-start` asks once whether to turn on updates. A no is final. You can turn updates on later in `/plugin`, on the Marketplaces tab, under eververb.

If you say yes, Claude Code checks the eververb catalog after your first message in a session. A new everjobs version loads in your next session or after `/reload-plugins`.

To update by hand, run `claude plugin update everjobs@eververb`, then start a new session.

## Uninstall

Run `claude plugin uninstall everjobs@eververb`.

To remove the eververb catalog too, run `claude plugin marketplace remove eververb`. This also deletes the settings entry that turns on updates and uninstalls every plugin from that catalog.

If Claude Code adds the catalog again at the next start, a settings file still declares it. Remove its `extraKnownMarketplaces` entry for eververb.

## Credit

The search sources, search rounds and contact rules build on [vraspar/find-jobs](https://github.com/vraspar/find-jobs).

## Develop and test

This repo also holds a dev catalog, `everjobs-dev`, for testing a branch or `main` before a release. A release moves the pinned commit in the eververb catalog (BackTrackCo/eververb). Do not install the dev catalog next to `everjobs@eververb`.

```sh
npm test            # node --test, no dependencies, no network
npm run check:dashes
```

Tests use recorded board responses in `tests/job-search/fixtures/` and a temporary `HOME`. They never touch real settings, state or Tenjin config.

everjobs uses the MIT License (see `LICENSE`). `skills/everjobs-start/NOTICE.md` credits the material the skill builds on.
