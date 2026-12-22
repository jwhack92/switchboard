# Job: answer a waiting session from anywhere, in a small window

Start from `origin/integ/features-next`. Your branch: claude/answer-box.

A key brings Switchboard to the front from any program (look for `globalShortcut` and the setting for it). Its user works in another program most of the time, with 5 to 20 sessions, and wants to answer the one that waits without three windows coming over the work.

Build a small window, opened by a key of its own (off until the user sets one, in the same place and way as the present one) and from the icon in the notification area when that is on: it shows what waits for the user, the oldest first: name, project, the question with its answers as buttons, or the last words of the answer and a field for the next message. Everything it needs exists: "Waiting for you", the answers from that list, the next messages. **Use those functions; write no second way into a terminal.** Their care stays: nothing is typed when the prompt is not empty or the question on screen is not the one shown any more; then it says so and offers "Open the session".

How it behaves: opens within 200 ms on the display with the pointer, near the middle, right at 100 to 200 percent and on displays of different scaling; the first answer does not have the keyboard, so that a key typed for the program before cannot answer (numbers and Enter work once an arrow or Tab was pressed, or after half a second without a key: choose and say why); Escape closes it and gives the keyboard back to the program before; after an answer the next one shows, and after the last one it says that nothing waits and closes. It is no session window: not in the list of windows, not saved, not counted when the last window closes, and it stops with the app. Not made at the start of the app: only at the first use.

Look at screenshots of it with none, one and nine waiting, long questions, at 100 and 200 percent. Tests, a smoke check, a Help entry, a paragraph in docs/what-needs-you.md.
