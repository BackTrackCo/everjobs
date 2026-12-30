# everjobs

everjobs is a Claude Code plugin that finds jobs, explains why they fit, and fills out applications from your resume. **By default, you approve each application before everjobs submits it.**

## Install

You’ll need Node.js 20 or later. Run this in Claude Code.

```text
/plugin install everjobs --marketplace BackTrackCo/eververb
```

You can also install from your terminal.

```sh
claude plugin install everjobs --marketplace BackTrackCo/eververb
```

## Start your search

1. Open a new Claude Code session and run `/everjobs-start`. If another command uses that name, run `/everjobs:everjobs-start`.
2. Answer four short messages: your resume (a file or pasted text), what everjobs read in it with a few questions on places, sponsorship, pay and what to skip, the way you want to apply, and whether to use any [paid extras](#what-you-can-do).
3. The first search starts. A first search often takes 10 to 25 minutes. everjobs shows the best jobs, and you pick the ones it goes after. By default nothing goes out until you say yes. Ask it to fill or send from the start, and there is no pick.

What you want is kept in one document, in your own words. Change it in chat at any time.

> Look for remote backend roles in Canada. Skip management positions. Show me up to five new matches a day and ask before applying.

The default is up to 20 jobs on the first day, then 5 a day. While a session is open it searches each day, and when you run `/everjobs-start` again and your last search is old, it searches again. Say "only when I ask" or another pace to change that. To have it search while no session is open, tell it when: it sets up a wake on your computer, such as a scheduled task, and tells you how to stop it, or that it can't. To fill or submit forms, enable Claude in Chrome and keep Chrome open.

## What you can do

| Task | Included | Optional paid extras from eververb |
| --- | --- | --- |
| Find jobs | Company boards on Greenhouse, Lever and Ashby, Hacker News, Y Combinator, freelance feeds and web search | **More job sources**: job platforms, company career sites, hiring posts on X and LinkedIn, and freelance projects |
| Find people | Team pages, talks, blog posts and public profile links | **Hiring managers** by title and company |
| Find events | Public event pages of companies you like, for the next 60 days | |
| Write applications | Claude writes the answers, cover letters and messages | |

The offer says what each paid extra costs before you choose. Choose any or none. You add money to a prepaid balance once, within your spending limits, and nothing renews.

Name a company to follow its job board. When a hiring post asks for an email or a message, everjobs writes it. It can also find who hires at a company and draft a LinkedIn note, X message or email for you to send. everjobs never registers you for an event.

## Writing in your voice

The writer uses your resume and your document, including what you put there about how you write. Give it a text you wrote and it goes into the document as an example. If a required question needs information you haven't provided, everjobs asks you. Check each draft for accuracy, especially numbers and claims about your work.

## How you apply

| Mode | What happens |
| --- | --- |
| **Fill and send after your yes** (default) | See each application and what everjobs wrote itself. Say "send it" to let it submit. |
| **Find the jobs** | everjobs lists each job with its link and the reason it fits. You apply yourself. |
| **Fill them, you press submit** | everjobs fills the form and leaves it open for you to check and submit. |
| **Send on its own** | Only after your own sentence about sending, everjobs applies to the jobs that fit what you told it. Say which jobs to send, which to show you first and which only to list. |

Before it starts sending on its own, everjobs tells you which jobs, where and how many, and advises you to check the first filled form. It agrees to required legal terms only when you have said it may, and leaves optional boxes empty. It checks a box saying you didn't use AI only when your own words say so. Answers that come from what you told it, such as visa or relocation, go out without asking again. When your words do not settle one, it holds that application and goes on with the others.

**If a form requires pay,** everjobs uses what you said to ask for. The lowest pay you would take is not treated as the pay to ask for. With no rule from you, it asks.

Before it submits a form, the form is read back and checked. If a required field is still blank, everjobs doesn't submit. Ask "what did you send?" to see what went out. Say "pause" to stop all sending, emails included. Say "show me each one first" to return to single yeses.

everjobs looks for the employer's application page. It never applies on LinkedIn, Indeed or other [excluded sites](skills/everjobs-start/scripts/lib/sites.mjs). It stops at sign-ins, account creation and bot checks. It records submissions to avoid duplicates.

## Where your data goes

- **Local records** include your resume, your document, answers and send records. They stay on your computer through plugin updates.
- **Searches** use role, company and location terms. A paid search sends them to eververb. A LinkedIn profile link of yours is read through eververb only after your yes to its price.
- **Tool suggestions** of eververb apply across Claude Code chats on this computer. When suggestions are on, eververb receives your current prompt and up to six preceding messages. Even skipped suggestions can use your balance. You can turn suggestions off separately.
- **Writing** runs in your Claude Code session: the writer reads your resume, your document, the posting and the form.
- **Applications** send form answers and uploads to the employer. An email goes through your own mail tool, only to an address published in a hiring post, or to your referrer when you ask and say yes. You see it first unless you said that emails go out on their own too.
- **Remote Control** stores the session transcript on Anthropic’s servers to sync your devices.

## Updates and removal

everjobs asks once about automatic updates. You can change your choice in `/plugin` under **Marketplaces → eververb**. After an update, start a new session. A session that was open during the update to this version stops its job search and tells you to do the same.

| Action | Terminal command |
| --- | --- |
| Update everjobs | `claude plugin update everjobs@eververb` |
| Uninstall everjobs | `claude plugin uninstall everjobs@eververb` |
| Remove the marketplace **and all its plugins** | `claude plugin marketplace remove eververb` |

<details>
<summary>Troubleshooting updates and removal</summary>

- If automatic updates are on and stop arriving, check whether `DISABLE_AUTOUPDATER=1` is set.
- If the marketplace reappears after removal, remove the `eververb` entry under `extraKnownMarketplaces` in your Claude Code settings.

</details>

[Contributing](CONTRIBUTING.md) · [MIT License](LICENSE)
