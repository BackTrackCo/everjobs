# everjobs

everjobs is a Claude Code plugin that finds jobs, explains why they fit, and drafts applications from your resume. **By default, you approve each application before everjobs submits it.**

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
2. Drop in your resume file or paste the text. Tell everjobs where you want to work, where you need sponsorship, and what to prioritize or skip.
3. Say how you want to apply and whether to use any [paid extras](#what-you-can-do).
4. Review the first matches in the same session. By default, you pick which jobs to pursue before everjobs fills any forms.

You can change your preferences in chat at any time.

> Look for remote backend roles in Canada. Skip management positions. Show me up to five new matches a day and ask before applying.

By default, everjobs searches each day and brings you the 5 jobs that fit best. Say it in your own words to change that, for example “as many as possible”, “only on weekdays”, “use at most half of my weekly Claude limit” or “only spend $2 a month on paid searches”. Searches run while Claude Code is open and your computer is awake. If you miss a search, it runs when you return and send a message. To fill or submit forms, enable Claude in Chrome and keep Chrome open.

## What you can do

| Task | Included | Optional paid extras from eververb |
| --- | --- | --- |
| Find jobs | Company boards on Greenhouse, Lever and Ashby, Hacker News, Y Combinator and web search. Ask to include freelance boards. | **More job sources** include LinkedIn, Indeed, hiring posts on X and Upwork projects |
| Find people | Team pages, talks, blog posts and public profile links | Find hiring managers by job title and city |
| Find events | Public event pages for companies you’re interested in | Additional searches across the web, X and LinkedIn |
| Write applications | Claude Opus drafts answers, cover letters and outreach | **Better writing** |

Setup shows a monthly estimate for each paid extra. Choose any combination or skip them all. You pay as you go from a prepaid balance, within your spending limits. Nothing renews automatically.

Name a company to follow its job board. Ask everjobs to draft a referral request, LinkedIn note or X message for you to send. Turn on events to find meetups and talks featuring your target companies in the next 60 days. everjobs never registers for you.

## Writing in your voice

Both writers use your resume, saved facts and writing rules. Here’s how a cover letter for a database migration role might connect your past work to the job.

> When we moved billing to Postgres, I ran both systems in parallel and compared invoices before switching over. For your migration, I’d start by replaying a month of usage to see where the totals differ.

To help the writer match your voice, add a sample email for outreach or a longer piece for application answers. You preview the excerpts before deciding whether to share them. The writer uses them for style only.

If a required question needs information you haven’t provided, everjobs asks you. Check each draft for accuracy, especially numbers and claims about your work. Approving a draft covers only that job. Facts you supply can carry over to other applications.

## How you apply

| Mode | What happens |
| --- | --- |
| **Fill and send after your yes** (default) | Review each application with new answers highlighted. Approve it to let everjobs submit. |
| **Find the jobs** | everjobs opens the job page. You apply yourself. |
| **Fill them, you press submit** | everjobs fills the form and leaves it open for you to check and submit. |
| **Send automatically** | After you opt in, everjobs can apply to jobs you pick and strong matches in your chosen locations, subject to your current rules. |

Before the first automatic submission, you review a filled form unless you’ve already approved three applications in a row without edits. **Automatic mode accepts required legal terms by default.** It can also send a pay answer based on your instructions without asking again. If that answer is unclear, it holds the application and keeps going with the others. Other new answers it writes wait for your approval. You can change each permission. everjobs only checks a box saying you didn’t use AI if you explicitly tell it to.

**If a form requires pay,** everjobs follows your instructions for that job. By default it uses your target or the midpoint of the posted range for that office, whichever is higher, and stays within the advertised limits. With only a starting rate or a ceiling, it respects that limit. You can ask for any job, company or location to be handled differently. It keeps a private minimum private unless you ask it to share it.

Before it submits a form, the helper that filled it reads it back and fixes what is wrong. If a required field is still blank, everjobs doesn’t submit. Ask “what did you send?” to see each answer and where it came from. Say “pause” to stop all sending, intro emails included.

Say “ask me again” to return to individual approvals. Changes to permissions and writing approvals appear in your next report.

everjobs looks for the employer’s application page. It never applies on LinkedIn, Indeed or other [excluded sites](skills/everjobs-start/SKILL.md#gates-hard-first). It stops at sign-ins, account creation and bot checks. It records submissions to avoid duplicates.

## Where your data goes

- **Local records** include your resume, profile, rules, answers and application history. They stay on your computer through plugin updates.
- **Searches** use role, company and location terms. eververb can also receive LinkedIn links, past employers and candidate profiles. If eververb is ready, it reads a LinkedIn resume link once without a separate prompt, even if you skipped the extras.
- **Tool suggestions** apply across Claude Code chats on this computer. When suggestions are on, eververb receives your current prompt and up to six preceding messages. Even skipped suggestions can use your balance. You can turn suggestions off separately.
- **Writing requests** send relevant job and contact details, resume text, profile facts, answers and writing rules to Claude Opus or eververb’s writer. With every form, they also send your whole note about the search. Opus takes over if the paid request fails. Each request can include up to 200 words of approved excerpts, even during automatic runs. Edits require fresh approval. You can stop sharing at any time.
- **Applications** send form answers and uploads to the employer. Intro emails go through Gmail only to addresses published in hiring posts. You choose which to send unless you separately allow automatic emails.
- **Remote Control** stores the session transcript on Anthropic’s servers to sync your devices.

## Updates and removal

everjobs asks once about automatic updates. You can change your choice in `/plugin` under **Marketplaces → eververb**. A running search switches versions after any open batch of applications finishes.

| Action | Terminal command |
| --- | --- |
| Update everjobs | `claude plugin update everjobs@eververb` |
| Uninstall everjobs | `claude plugin uninstall everjobs@eververb` |
| Remove the marketplace **and all its plugins** | `claude plugin marketplace remove eververb` |

<details>
<summary>Troubleshooting updates and removal</summary>

- With automatic updates on, everjobs checks between searches at most once every six hours. If updates stop, check whether `DISABLE_AUTOUPDATER=1` is set.
- If the marketplace reappears after removal, remove the `eververb` entry under `extraKnownMarketplaces` in your Claude Code settings.

</details>

[Contributing](CONTRIBUTING.md) · [MIT License](LICENSE)
