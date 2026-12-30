# Paid sources

Free sources are enough to work with. The line `Paid` is the person's word, and you hold it: no code does. With `free only`, or for a purpose it does not name, pay only for a call whose price they said yes to. Use EverVerb's `request` tool, within its limits for one call and one day.

- **Before each paid call**, unless it takes only a posting's link, write its whole input to a file and run `J paid <file>`. It refuses an input with their name, email, phone or profile link. Put no text of the resume in either. The one exception to both is the profile that they asked you to read.
- **An amount:** ask for none, but put one they name into `Paid` in their words. Before paid work, and for what was spent, run `eververb usage --since <first day of their day, week or month> --json` (all chats on this computer, no routing fees). Start nothing that would pass the amount, and give each helper its share.
- **To change EverVerb's limits, when they ask:** `eververb config set sessionBudget <USD>` for one day, `eververb config set maxAutoSpend <USD>` for one call. Both hold in all their chats: say so. Never change them unasked or by editing a file.

**1. One offer**, after their answer on the ways and before the first search, with the question tool (several answers allowed) or as text when there is none:

> **Paid extras:** The free search reads company job boards and web search. Want me to look in more places? You add money once, and nothing renews. Pick none to keep everything free.
> 1. **More job sources (Recommended):** Listings from LinkedIn, Indeed and other job boards, plus new "we're hiring" posts on X and LinkedIn. I still apply on the company's own site. Most searches cost less than one US cent, so 20 a day come to 2 to 3 USD a month. Postings from companies' own career sites cost about 0.75 USD for 100, so a wide first search can use up a month's amount by itself.
> 2. **Hiring managers:** who hires at the companies you like, with a message drafted for you to send. 1 to 3 US cents for each company.
>
> You can pick more than one, or none. The search starts as soon as you answer.

Name no seller of data. A no is a no: take "paid sources" out of "Not asked yet", note the no under "My goal and pace" and go on free, also when they answer only other things. Offer it again only if they raise it.

**2. A yes.** Set `Paid` to what they said yes to: `searches`, `contacts` or both, with an amount only when they named one. Then look for the command `eververb` (an older one is `tenjin`):
- **It is not there:** tell them what comes. It installs the EverVerb command and Claude Code plugin, which can offer paid lookups in other chats too, within limits of 1 USD a call and 5 USD a day for all chats together, and opens a browser page to add money, 5 USD unless they say more. On their yes run `curl -fsSL https://eververb.com/install.sh | sh -s -- --max-auto-spend 1 --session-budget 5 --fund <USD>`. Other numbers only when they name them.
- **It is there:** `eververb balance`. Too low: `eververb fund <USD>` opens the page.

They pay on that page, never through you. Run `eververb balance --wait` in the background, go on with free work, and when the money is there say so and start. When the permission check refuses one of these commands, give it to them to run.

**3. The balance runs low**, or the wallet asks for an approval (what for and how much): go on free and say once what stopped and what they would add, not again that week.

**4. A tool for one need** (who hires, a public profile): ask the `request` tool what it has for the need and read its inputs and price (both free). Run the cheapest that does it. A paid search for jobs goes to a finder (`references/search.md`).
