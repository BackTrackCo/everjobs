# Paid extras

Paid extras run through Tenjin: more job sources, hiring managers, better writing. Only what the person picked runs, and until they pick nothing paid runs. The free path always works.

Code decides when to ask about money, how much, and what to print. You ask, record and run the printed steps, only in an attended turn. Say nothing of your own about price, total, limit, seller or model.

## The card at setup

After `J start record` and before the first search, for everyone with no pick yet. `J ask money` prints one question that allows several answers. Record with `J money pick <features>` (`sources`, `contacts`, `writing`, comma separated), or `J money pick none` for no option, "none" or "free". Pass only what they picked, never one they declined; when it is unclear, ask once.

On a pick, follow `next` and `install.steps`, and start the free search at once: paid sources join when `J tenjin` says `ready`.

## Later

- **On and off:** `J sources on|off`, `J contacts on`, `J contacts count 0` (stops the weekly hiring managers), `J writing on|off` (off: Opus writes from the next round). When the output is the card, Tenjin is not there yet: ask it for all they want, and record it before you install.
- **"Add paid extras":** `J money add-tenjin`.
- **An `ask: "money"` or a `moneyAsk`** (`runway` or `limit`): ask it at once with the question tool, exactly as printed, then `J tenjin ask-done yes|no --kind runway|limit`. On a yes, run its `install`.
- **`payment.line`:** a payment did not finish. Say it once; the free search goes on.
- **`budgetRaise`:** do its `next` and name no limit to them. A limit they set changes only on their yes to the limit ask.
- **`cost.line`, and the money lines in a report:** say them as printed.
- **They want the Tenjin offers to stop:** in an attended turn, run `eververb config set router.enabled false` (or `tenjin`, if it is installed under that name). Leave their paid extras and every other setting alone.
