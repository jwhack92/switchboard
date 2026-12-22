# claude/small-gets-5: small things other versions have, part 5
Start from origin/integ/features-next (`git checkout --no-track -b claude/small-gets-5 origin/integ/features-next`). Other branches are joined with this line all day, so keep every change small and local. Each step its own commit, with a test that failed before where there is behavior. The tests must also hold on Windows (paths, line ends, files held open, no signals, a busy computer: no test may need something to happen within less than a few seconds). Push finished steps early, and end with something whole.
Build these small things, each a commit of its own with its line in Help and README. Leave one out, and say why, when it would make the app harder to understand:
1. The row card of a session names its folder, when that is not the folder of the group, and the memory its programs use.
2. "Up next": one key goes to the next session that needs you, then to those that are done and not read, in the order they have waited (see what `Needs you` and the unread list already do; do not make a second list).
3. In the grid: "Mark all as read" with Undo, and "Stop all that are shown…" which asks once.
4. Buttons whose action has a key say the key in their title, everywhere the same way, from the one list of keys (they follow a changed key).
5. No animation runs in a window that does not have the keyboard for a minute, or is covered; measure the processor time of three windows at rest before and after.
6. Named plain terminals keep their name, star and icon after a restart of the app.
7. A filter can be turned round ("not running", "not from a schedule") without a longer menu.
Look at how the same thing is done elsewhere in the app first, and use its words.
