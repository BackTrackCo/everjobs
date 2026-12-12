# everjobs

Job Search for Claude Code, as a plugin. Every day it reads the public job boards of the companies you watch (Greenhouse, Lever and Ashby), checks and ranks what is new, and tells you what fits. For the ones you like it prepares answers and, through Claude in Chrome, fills the application with you saying yes to each one. It never hides that it is automation and never goes around a CAPTCHA or bot check: it stops and hands that step to you.

[![View the Job Search skill](https://img.shields.io/badge/Agent%20Skill-View%20SKILL.md-24292f?logo=github)](skills/everjobs-start/SKILL.md)

## Install

Claude Code only. It needs Node 20 or later on your PATH. Ask your agent to install the everjobs plugin from the eververb catalog (Claude Code calls it a marketplace), BackTrackCo/eververb. From a terminal:

```sh
claude plugin install everjobs --marketplace BackTrackCo/eververb
```

In a Claude Code session:

```text
/plugin install everjobs --marketplace BackTrackCo/eververb
```

Then start a new session and run `/everjobs-start` (or `/everjobs:everjobs-start` if another command already uses `/everjobs-start`). It asks you to share your resume (a file, a link or the text), then one question with a plan it read from your resume, and the first search and report follow in the same session.

## Update

The first `/everjobs-start` asks to turn on updates after the first report (a person who moved from the old skill is asked at their next start). It asks only once, and a no is final. You can turn updates on later in `/plugin`, on the Marketplaces tab, under eververb. On your yes, Claude Code checks the eververb catalog after your first message in a session, and a new everjobs version loads in your next session or after `/reload-plugins`. To update by hand, ask your agent to update the everjobs plugin, or run `claude plugin update everjobs@eververb`, then start a new session.

## Uninstall

Ask your agent to remove the everjobs plugin, or run `claude plugin uninstall everjobs@eververb`. To remove the eververb catalog too, run `claude plugin marketplace remove eververb`: it also deletes the settings entry that turns on updates, and uninstalls every plugin from that catalog. If Claude Code adds the catalog again at the next start, a settings file still declares it: remove its `extraKnownMarketplaces` entry for eververb there, or ask your agent.

## What it does

- **Watched companies, free.** When you ask for a company by name or with a careers link, its board is added and stays until you remove it. Code reads each listed board every sweep, with no model tokens.
- **Daily search.** Watched boards, Hacker News "Who is hiring?" and public Y Combinator job pages. With Tenjin, routed search also covers job listings, other job sites, and X and LinkedIn posts, within your spend limits.
- **Review.** A subagent reads each job's own text, your facts and your note, and marks the job fit, possible or no, with a reason.
- **Prepare and apply.** Answers come from your profile and saved answers; free text is written from your resume, the job text and your own writing rules. A subagent drives your real Chrome through Claude in Chrome, one job per host at a time, only from the sheet you saw. Attended is the default: nothing is submitted without your yes for that job. Unattended is opt-in, with your own rules, a recorded consent and a dry run first.
- **Jobs on job sites.** It finds hiring posts and listings there, but never applies on those sites, because their terms ban automated use: it finds the same job on the employer's own site and applies there.

`skills/everjobs-start/SKILL.md` and its `references/` hold the full rules.

## Safety, with no hook

Job Search's code changes one Claude Code setting, and only after your yes: it turns on auto-update for the eververb catalog. In code: a job is handed out only in an open batch, only as the employer's own posting, and the commands that change what a submit may do (rules, consents, the profile, answers, writing approval) are refused while a batch is open. The rest is a rule in the browser subagent's task, because nothing in code sees its clicks. Every consent change and writing approval shows in your next report and in a notification. The plugin ships no hooks and no agent files.

## Where your data goes

Your resume, profile, rules, saved answers and application records stay in `~/.tenjin-skills/` on your computer, and an update of the plugin leaves them as they are. Searches send only search terms (your role and place), through Tenjin. To write, the skill gives your resume, the job text, your answers and your writing rules to a Claude Opus subagent, so they go to your Claude model provider, as all Claude Code work does. Each application sends what the form asks for to that employer. With Remote Control on, the session transcript is stored on Anthropic's servers to sync your devices.

## Credit

The search sources, the search rounds and the contact rules build on [vraspar/find-jobs](https://github.com/vraspar/find-jobs).

## Develop and test

This repo also holds a dev catalog, `everjobs-dev`, to test a branch or `main` before a release. A release moves the pinned commit in the eververb catalog (BackTrackCo/eververb), and the dev catalog must not be installed next to `everjobs@eververb`.

```sh
npm test            # node --test, no dependencies, no network
npm run check:dashes
```

Tests use recorded board responses in `tests/job-search/fixtures/` and a temporary `HOME`; they never touch real settings, state or Tenjin config.

Licensed under the MIT License (see `LICENSE`); the material the skill builds on is credited in `skills/everjobs-start/NOTICE.md`.
