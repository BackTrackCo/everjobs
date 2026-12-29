# Paid sources

Free sources are enough to work with. Paid ones reach what the free ones cannot. The line `Paid` is the person's word, and you hold it: no code does. With `free only`, or for a purpose that it does not name, make no paid call but one whose price they said yes to. Paid work is done with EverVerb's `request` tool, in the normal way, within its own limits for one call and for one day.

- **Before each paid call**, but one that takes only the link of a posting, write its whole input to a file and run `J paid <file>`. It refuses an input with their name, email, phone or profile link. Put no text of the resume in either. The one exception to both is the profile that they asked you to read.
- **An amount:** ask for none. When they name one, put it into `Paid` in their words. Before paid work run `eververb usage --since <first day of their day, week or month> --json`: it counts all chats on this computer, and no routing fees. Start nothing that would pass the amount, and give each helper its share. The same command answers what was spent.
- **They ask to change what EverVerb may spend:** `eververb config set sessionBudget <USD>` for one day, `eververb config set maxAutoSpend <USD>` for one call. Both hold in all their chats: say so. Never change them unasked, and never by editing a file.

**1. One offer**, before the first search, with the question tool (several answers allowed) or as text when there is none:

> **Paid extras:** The free search reads company job boards and web search. Want me to look in more places? You add money once, 5 USD or more, and nothing renews. Pick none to keep everything free.
> 1. **More job sources (Recommended):** listings from job platforms, plus new "we're hiring" posts on social sites. I still apply on the company's own site. Most searches cost less than one US cent, so 20 a day come to 2 to 3 USD a month. Postings from companies' own career sites cost about 0.75 USD for 100, so a wide first search can use up a month's amount by itself.
> 2. **Hiring managers:** who hires at the companies you like, with a message drafted for you to send. 1 to 3 US cents for each company.
>
> You can pick more than one, or none. The search starts as soon as you answer.

Name no seller of data. A no is a no: take "paid sources" out of the line "Not asked yet", write their no under "My goal and pace", and go on free. The same when they answer other things and not this. It is not offered again unless they bring it up.

**2. A yes.** Set `Paid` to what they said yes to: `searches`, `contacts` or both, with an amount only when they named one. Then look for the command `eververb` (an older one is `tenjin`):
- **It is not there:** tell them what comes. It installs the EverVerb command and its Claude Code plugin, which can also offer paid lookups in other chats, within its limits of 1 USD a call and 5 USD a day for all chats together, and it opens a page in their browser to add the money, 5 USD unless they say more. On their yes run `curl -fsSL https://eververb.com/install.sh | sh -s -- --max-auto-spend 1 --session-budget 5 --fund <USD>`. Other numbers only when they name them.
- **It is there:** `eververb balance`. Too low: `eververb fund <USD>` opens the page.

They pay on that page, never through you. Run `eververb balance --wait` in the background and go on with the free work. When the money is there, say so and start the paid searches. When the permission check refuses one of these commands, give it to them to run.

**3. The balance runs low.** Go on with the free sources, and say once what stopped and what they would add. The same when the wallet asks for an approval: what for and how much. Not again in the same week.

**4. A tool for one need** (who hires, a public profile): ask the `request` tool what it has for the need, and read the text of one for its inputs and its price. Both are free. Take the cheapest that does it, and run it. A paid search for jobs goes to a finder (`references/search.md`).
