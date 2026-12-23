# usage-why: what used my limit

Start from `origin/integ/features-after`.

Tonight the use of the user's weekly limit went from 38 to 47 percent within 50 minutes, with 20 sessions, agents and workflows running, and neither they nor the session that helps them could say what it was. The app knows the limit (usage-source.js, plan-use.js: read what is there and how it was meant) and counts the tokens of every answer (token-usage.js, the token store with session, project, model, agent). Bring the two together.

1. On the usage page, where the limits are: a click on a limit shows what used it: the sessions of that time by their share, the largest first, with name, folder, model, how much of it was agents and workflows; and the hours, so that a jump can be seen and clicked to see which sessions worked then. "Today", "this week since the reset", "the last hour".
2. Be honest: the share is an estimate from tokens weighted by the price of model and kind (new, read from the cache, written to it, output); what the account used elsewhere (another computer, the cloud, the web) is the difference and is named as such: "not from this computer: about 3 points". Never a number more exact than it is. Say when the history of the limit has gaps because the app was not running.
3. When the use rises much faster than usual, the status bar says it once, in one line: which session it is most likely, with a click that leads to the list; not more than once an hour, and it can be switched off where the other notices are.
4. The history of the limit percentages is kept in the store that is there, small (one row when the number changes), and is deleted with the token history.
5. Speed: with 800,000 answers the page must be there as fast as now, no query in the main process.

Simple to look at: one list with bars, one row of hours. No new tab, no new setting beside the one for the notice. Tests with invented numbers, a smoke check, a Help entry with other words for it ("limit", "quota", "expensive"), a paragraph in docs.
