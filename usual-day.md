# Job: a usual day, counted

Start from `origin/integ/features-next`. Your branch: claude/usual-day.

Many features came in during the last day. Nobody has yet gone through a whole usual day with all of them together. Its user has 5 to 20 sessions in several projects, three windows, and little patience for boxes.

Do these in the real app under xvfb with the stand-in for claude, with 15 sessions in 6 folders, 4 of them running, and write down for each: clicks and keys needed, what had to be searched for, what was in the way, how long until it showed (measured), and a screenshot of each step at 1300 and 900 pixels width:
1. open the app in the morning, and get back to yesterday's work; 2. see which sessions need an answer, and give it; 3. start a new session in a folder used yesterday, and in one never used; 4. find something said last week; 5. look at what a session changed, and commit it; 6. open a file that a session names; 7. put a session into another window and back; 8. send the same message to three sessions; 9. put away what is finished; 10. see how much of the limit is left; 11. change the model of a running session; 12. stop everything in one project; 13. close a window by mistake, and get it back; 14. close the app at night.

Then **repair the seven things that cost the user the most**, the largest first: a step that can go, a word that is not understood, a button that is not where one looks, two things that do nearly the same, a note that covers what is needed, a place that jumps. Rather take something away than add something: no new setting, no new page, at most one new menu entry. Do not redesign what works, and leave every key as it is. Test first where behavior changes, screenshots before and after. The report has the table of the 14 with before and after, and what you would do next.
