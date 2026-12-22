# claude/small-gets-4: small things other versions have, part 4
Start from origin/integ/features-next (`git checkout --no-track -b claude/small-gets-4 origin/integ/features-next`). Other branches are joined with this line all day, so keep every change small and local. Each step its own commit, with a test that failed before where there is behavior. The tests must also hold on Windows (paths, line ends, files held open, no signals, a busy computer: no test may need something to happen within less than a few seconds). Push finished steps early, and end with something whole.
Build these small things, each a commit of its own with its line in Help and README. Leave one out, and say why, when it would make the app harder to understand:
1. `F6` moves the keyboard from the terminal to the list of sessions and back, `Shift+F6` the other way, through the parts of the window in the order they are seen.
2. `F11` also works while the keyboard is in a terminal (the program gets it when a setting of the keys says so).
3. A setting for the line height of the terminal, beside the font, 1.0 to 1.6.
4. The menu of a folder in the Sessions list has "Stop all sessions…", which names them and asks once.
5. Rename in the menu of a session in the Projects tab.
6. In the archive: choose several and bring them back together; bring back a whole folder.
7. Fork from the menu of a session in the Projects tab.
8. A stopped session says how full its context was at the end (in its card).
Look at how the same thing is done elsewhere in the app first, and use its words.
