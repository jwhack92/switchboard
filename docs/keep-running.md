# Keeping sessions over a quit, an update or a crash

**Global settings > Keep sessions running when Switchboard closes** lets Claude sessions and plain terminals go on without Switchboard. The next start has them again: in the windows they were in, with their text, the keyboard in the window you used last, and saying whether they work, wait for you or have ended. It is off at first.

It holds for sessions started after you turned it on. One that was running before ends with Switchboard; start it again to have it kept.

| | With the setting on |
|---|---|
| Close or quit | Sessions go on. The question before a quit offers **Close, sessions go on** and **Close and stop them**. With **Ask before quitting** off, or when none of them works or waits for you, nothing is asked and they go on. |
| Restart for an update | Sessions go on, without a question about them. |
| Switchboard crashes | Sessions go on. |
| The part that keeps them running ends or is ended | They end, and keep their text on screen. The next start offers to reopen the Claude sessions. |
| Sign out, shut down, restart the computer | Everything ends. The next start offers to reopen the Claude sessions, as without the setting. |

**Reopen last sessions at startup** is not needed for this, and does not ask about sessions that went on.

## What to know before you turn it on

- **They work and cost while nobody looks.** A session that works goes on using your plan. One that asks waits, and no notification comes while Switchboard is closed.
- **Tasks end** with Switchboard, and text that is not saved is lost, as before. The question still names both.
- **A schedule starts nothing** while Switchboard is closed. A run that has already started goes on.
- **A session that finished its work meanwhile** still runs and waits for you. **Since you were away** lists it as finished ([what needs you](what-needs-you.md)). In a window that has it on screen its row shows no mark, like any idle session.
- **A session that ended meanwhile**, or whose turn failed, is counted in the status bar at the next start, and **Show** lists it. A terminal is named there. If it was on screen, its last output is there. It waits for that in a file in the folder `terminals` of Switchboard's data, in your own user folder. Switchboard deletes the file once a window has the output, at a start more than a week later without showing it, and when you turn the setting off.
- **A session you stopped that does not end** is ended by force 20 seconds after Switchboard has closed.
- **Turning the setting off** does not stop anything at once. Sessions that were kept end at the next quit.

## Limits

- **The text is not endless.** Of what a session prints while Switchboard is closed, the last 4 MB are kept. After a crash there is no picture of the screen from before it, so the text is drawn again from those 4 MB.
- **A question a program asks its terminal**, for its size or colors for example, gets no answer while Switchboard is closed. Few programs mind.
- **The program Switchboard was started from can end them.** On Windows some programs end everything that was started from them when they end. Where that is so, the text at the setting says it. Start Switchboard from the Start menu instead.
- **IDE emulation.** Claude Code looks for Switchboard again by itself, but only for a short time. In one try each with version 2.1.355 it was connected again after 6 and after 15 seconds, and not after 28 and 45 seconds. A restart is usually quick enough. After a longer time the session goes on, but its diffs and files no longer open in Switchboard, and its header has the button **Connect again**. A click types `/mcp reconnect ide` into the session: only at an empty prompt, and once its turn has ended. A workflow or an agent that goes on in the background after the turn does not hold it up. Until then the button says **Connects later**, and a click takes it back. With version 2.1.358 on Windows 11 the connection was there in less than a second, without stopping the session and without using a model. If none comes, the button says so; then stop the session and open it again. With **Connect again by itself**, beside **IDE emulation** in **Global settings**, each session that lost the connection gets this line once without a click, under the same conditions. It is off at first. If the header says **No IDE emulation** instead, another program has taken the place where Claude Code looks for Switchboard, and only that helps.
- **An update can bring a new version of the part that keeps sessions running.** Usually the two still understand each other. When they do not, the status bar says how many sessions run in the older version, and **Stop them…** stops them. Their conversations can be resumed.
- **The part that keeps sessions running can hang.** The status bar then says that it does not answer. Sessions from last time may still run in it, so they are not offered for reopening, and a click on one asks first. They come back by themselves when it answers again. If it does not, restart the computer; that ends them, and their conversations can be resumed.
- **Two Switchboards with the same data folder:** only one can have the sessions. The other says so.
- **On macOS and Linux** a signal that ends Switchboard, such as Ctrl+C in the terminal it was started from, ends the sessions too. The setting has been tried on Windows 10 only.

## How it works

A small process without a window starts the terminals and keeps them. It is Switchboard's own program, on Windows and for an AppImage in a copy of its own (about 230 MB in the folder `terminals` of Switchboard's data), so that an update can replace the installed one. It ends by itself a minute after its last session has ended and no Switchboard is there. Other users of the computer cannot connect to it. In the Task Manager its name is `switchboard-terminals.exe`: ending it ends all kept sessions.

With the setting off none of this is started, and the copy is removed.

## The background sessions of Claude Code

Claude Code can also run a session without a terminal, in a service of its own (`/background`, `claude --bg`, `claude agents`). That has nothing to do with this setting. What Switchboard does with such sessions:

- One in the background service has the mark `background` in its row, or `works` or `asks` when it does.
- A click offers **Attach**. A version of Claude Code that does not know this gives no id, and then only the messages are offered.
- A session sent to the background from a terminal in Switchboard keeps its mark when that terminal has ended.
- Not marked: a background session whose process the service has ended to save memory. A click resumes it as usual.
