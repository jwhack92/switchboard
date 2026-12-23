# calm-screen: nothing comes by itself over what one reads, and the header of a session is understood at a glance

Start from `origin/integ/features-next` as it is when you start.

The user said today, about the box that opened when the pointer rested on a session: "the info i see when hovering a session isn't useful, and it covers the terminal". That box is being taken away elsewhere (public/sidebar-details.js, the menu of a row: leave them alone). An hour before they found a click confusing that jumped in the list. So: less that acts by itself, less to read.

**A. What comes by itself.** Find everything in the app that appears, moves, covers or takes the keyboard without having been asked for: boxes on hover or focus, notices, bars that push the terminal down, hints, news dots, panels that open because a session did something, things that light up or blink. For each write: when does it come, what does it cover or move, how long does it stay, what would be missed without it, how often a day does it come with 20 sessions. Then:
- it covers or moves the terminal and is not urgent: it no longer does (a place that is there anyway: the status bar, the row, the bell), or it goes;
- it is urgent (a question that waits, a session that failed): it stays, once, small, at the edge, and goes by itself when it is no longer true;
- a plain title text on a small icon button is fine and stays.
Do not add settings for this.

**B. The header over a terminal.** At the moment it can show, from left to right: the title (cut off while there is all this beside it), Remote, the model, Running, "249K / 1M · 62%" with a bar, "handoff off", "Auto handoff off", Ultracode, "Hand off", "IDE emulation", a stop button, Git history, Changed files, Files, "...". Take pictures at 1280, 1920 and 2560 pixels, at 100 and 150 percent. What does someone understand who has never read the documentation? "249K / 1M · 62%" is not 62% of 1M (it is the part of the limit for a handoff): numbers that seem to contradict each other must not stand side by side unexplained. Two or three things say "handoff": say it once. What is off, or cannot be pressed now, needs no words there. The title gets the room that becomes free. Nothing may be lost: what leaves the header is in its "..." menu, with its key if it has one. Keep the buttons that are used all day (model, Changed files, Files, stop) where they are.

Before and after pictures of each step by name in the report, a test for each change that fails without it, and all smoke sets that press things in the header corrected.
