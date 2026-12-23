# status-bar-room: in the status bar a name is there whole or not at all, by the room there is

Start from `origin/integ/features-after`. Seen in the app: in a window of 1024 pixels with a notice and "1 needs you", Saved prompts, Help and Processes are gone though half the bar is empty. public/bar-notices.css takes them away below fixed widths (900 and 1100), whatever else stands there. Those widths were measured before the bar got its new order (public/late-comers.css: `#status-bar-gap` takes the room, what comes and goes stands behind it).

Wanted: while a line or a notice is shown, the buttons that can wait (Saved prompts, Help, Processes, the memory, Kept awake) stay as long as there is room, and one that has none goes as a whole. Never a cut letter, never one under another, and nothing that is gone can be reached with Tab. What is in the bar for good keeps its place when a notice comes: a click presses what was seen. The least important goes first: memory, Processes, Saved prompts, Help.
Try CSS first (a box that wraps and shows only its first line; a container query). A little code that measures is fine too, but not at each frame, and not a forced layout while a session prints.

Measure it in the real app from 700 to 1700 pixels in steps of 25, with: a short and a long notice, a line of status-note.js with Undo, a set that starts, "1 needs you" and "12 need you", Stop scheduled tasks, the voice, Kept awake, low memory, two limits and four. In each: is a name cut, does something lie on something else, is a name gone though it would have had room? Put that as one check into scripts/smoke/late-comers.js (or a set of its own if it takes longer than 20 seconds).
Look at pictures of 5 of the widths yourself, in the dark and the light theme.
No other change of the bar. Tests in test/bar-notices.test.js say what holds now: change them where the rule changes, with the reason. Suite, --late-comers, --after-limit and the first set at the end.
