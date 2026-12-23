# quick-reload-2: join claude/quick-reload with what changed on the same path since

Start from `origin/integ/features-after`. Merge `origin/claude/quick-reload` into your branch (`git merge --no-ff`). It was built on 52a22823 and hands terminals to the next page as they are (public/terminal-carry.js), not as text. Five files conflict: preload.js, public/leave-text.js, public/session-snapshot.js, public/unsent-text.js, session-handover.js. These are two designs, not two spellings of one. Read both sides with their commit messages and tests before you write a line.

What came to features-after meanwhile, and has to hold for a terminal that is carried as well:
1. A frame that is half drawn: `isHalfDrawn` (session-snapshot.js), `isHalf`, `hasAll`, `isAll` in session-handover.js. The program draws itself again then, and no line is there twice.
2. After a reload a line is broken where it was, none is there twice, and the cursor is shown, also in a session behind another (fix/reload-text).
3. public/terminal-text.js writes gaps as spaces, keeps bold after dim. It stays the way for a terminal that cannot be carried.
4. public/console-redraw.js (Windows only) wraps `buffers.resize`, `service.scroll`, `print`, `carriageReturn`, `lineFeed` and `backspace` of a terminal, and keeps the sizes the console can still have. Lines that are put straight into the buffer go past all of them. What does it have to know after a carry: the size, the row of the cursor, that nothing is under way? Say it with a test in Node that feeds the sequences, as test/console-redraw.test.js does.
5. The mark "not sent": claude/review-joined-3 hands it over with `leaveUnsent` and `handOver`, quick-reload with `typedAt` in the carried rows. Keep one way, that also holds for a closed window, a move, and a terminal that went as text. The tests of both have to pass.
6. `leaveText` waits for its answer here, and is only sent there with one question at the end. Keep the quicker one only if nothing can be lost by it: show it.

Then prove it: the unit tests of both sides, `--text-kept` with the seeds 1 to 12, `--full-screens`, `--late-comers`, `--two-windows`, and scripts/bench/reload-steps.js before and after (14 full terminals: time, longest stop, lines lost). When a seed of --text-kept fails, find out whether it fails without your merge too, and repair it when it is on this path.
If the join costs more than it brings, say so with the numbers and stop: a reload that is slower but loses nothing is the better one.
No new features. The whole suite at the end.
