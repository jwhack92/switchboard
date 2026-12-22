# Job: the first ten minutes with Switchboard

Start from `origin/integ/features-next`. Your branch: claude/first-ten-minutes.

Everything in this app grew for somebody who has used it for months. Nobody has looked at what a person meets who opens it for the first time, with no sessions, no projects and no settings. Its user now sends it to other people, so this matters.

Do this in the real app under xvfb, with an empty data folder and an empty home, and write down every step with a screenshot at 1300 and 900 pixels width, at 100 and 200 percent:
1. the very first window: what does it say, what can be pressed, is it clear what to do first; 2. start a first session in a folder that has no repository, and in one that has; 3. what happens without `claude` on the computer at all, and with a version that is too old; 4. the first question Claude asks; 5. the first time a session finishes; 6. open the settings and find the three things somebody would change first (text size, colors, notifications); 7. find the Help, and in it the answer to "how do I see what a session changed"; 8. make a second window and the grid; 9. close the app and open it again.

Then **repair the seven things that lose a first-time user the most**, the largest first: a word nobody understands who does not know this app, an empty page that says nothing about what to do, a button whose name says the mechanism instead of the use, a question whose answers are not plain, a notice that cannot be acted on, a place where nothing happens visibly after a press. Rather take something away or say it plainer than add a tour or a wizard; no new setting, at most one new line of text per place. Every text in US spelling, short, saying what happens. Leave every key as it is, and change nothing that an everyday user relies on.

Test first where behavior changes, screenshots before and after. The report has, at its very top in five lines, what a first-time user still cannot find out by themselves.
