# leftovers: small things that are known and were put off

Start from `origin/integ/features-after`. Each its own commit, each with a test that fails without it. Leave one out rather than half done, and say why.

1. A card in the grid names a session by the newest part of its work ("... (10)"), the session list by the work itself. The same session has two names. The grid should say what the list says, everywhere it names a session, also in its tooltip for screen readers, in the switcher and in notifications.
2. The first opening of the window where a question is answered outside the app takes about 1.3 s on a slow computer. It could be made ready at a quiet moment after the start; measure what that costs in memory and at the start, and do it only if the start does not get slower and nothing is made for someone who has it switched off.
3. The monthly tidying of the databases stops the main process for about 0.9 s once. It should work in small steps or in a thread; no row may be lost when the app is ended in the middle, at ten moments.
4. Two sentences that say the same in different words: go through all questions before something ends or is deleted (stop, stop all, archive, delete, quit, remove a worktree) and what the status bar says afterwards. The same word for the same thing, what happens to the conversation and to files in the same place of each sentence, and the button named after what it does. Change words only, no behavior.
