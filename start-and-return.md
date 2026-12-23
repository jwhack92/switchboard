# start-and-return: the first minute after a start, with sessions that went on without the app

Base: origin/integ/features-later (`git checkout -b <your branch> origin/integ/features-later`). Merge it again before you finish.
A start with three windows and twelve sessions that went on, ended, failed, finished their turn or wait for an answer while the app was away, is the moment when somebody most needs the right picture. A fault there was found today only by chance (40e32d0a).
1. Walk through it in the real app as that person (scripts/smoke/keep-running.js is a beginning), each kind of session in front and behind, in one and in three windows, also after a crash and after the computer was asleep: what do the list, the status bar, the marks, "Since you were away" and the terminals say in the first second, after five and after sixty? Write down each thing that is wrong, late, twice, or gone before it was read.
2. What a person has to do to be back at work: count the clicks and the waiting until the first message can be typed into the right session. Make it fewer where that needs nothing new on the screen.
3. Repair what you find, smallest changes, each with a test that fails without it. No new bars, no dialogs, nothing over a terminal by itself, a click never moves the list.
Whole suite and the sets you touch before each push.
