# Seeing what needs you

## In the app

![Status Notifications](../build/screenshot-notifications.png)

- **Needs you** — A session that asks a question or wants a permission says **needs you** in every window until you answer. The taskbar button of its window flashes for some seconds if you are not in that window. Beside the gear stands how many these are; click it to find the next one in the list.
- **Working, finished and broken** — The sign in front of a session shows its state: a blue ring works, a tick has finished and you have not looked at it yet, a red triangle broke, a small dot waits for what you type. One that has worked on a request for half an hour also says for how long. Rest the pointer on **Sessions**, the first of the tabs over the list, to see how many there are of each, and of all sessions and folders. **turn failed** means that the service ended the turn while the session still runs, as when it is overloaded: rest the pointer on it for the reason, and tell the session to go on.
- **Not sent** — You typed something into a session, or put it there, and went on without `Enter`: its row says **not sent** in every window. It goes when you look at the session or the session works again; a turn that begins by itself while a workflow runs leaves it. While it works or asks something, that is shown instead.
- **Is it stuck?** — **Details** in its menu says how long it has been working and at what: `Run the tests · for 8m`. That is what Claude said the step is for, or the command itself when it said nothing. When no tool runs, it says when it gave the last sign.
- **Outside this window** — A mark says that another window shows the session, that it runs in another program, or that it works or asks in the background.

## Answer without opening the session

`Ctrl+Shift+A`, the count in the status bar, or **Needs you** in the View menu lists the sessions of all windows that wait for your answer, the longest wait first. Each shows its question and its choices as buttons, and a click on its name leads to it. A press sends that number, but only if the session still shows the same question. A choice that wants text has no button: open the session for it. Questions that are long or cannot be read for certain have only **Open**. In the session grid the choices are on the card. The list closes itself after the last answer.

## Go to the next one

**Up next**, `Ctrl+Shift+J`, goes to the session that has waited longest for you, the next one the time after. Those you have not looked at yet come first. When you have been to all of them, or none needs you, it goes to those of this window that finished and that you have not read, the longest wait first. A window does not know what is unread in another one.

## Set a question aside

**Set aside…** in the menu of a session, or in the quick switcher for the session on screen, is for a question that can wait: for an hour, until tomorrow, until a time you pick, or until the session does something new.

- Until then the session is in no count, not in **Needs you**, and has no notifications and no voice. Its row stays in the list and says until when.
- A new question brings it back sooner, unless you turn that off in the box.
- **Bring back** in the same menu, or on the row, ends it at once.
- It outlasts a restart of the app, but not for a plain terminal, which ends with the app.

## After a break: Since you were away

`Ctrl+Shift+S`, or the View menu, shows what each session of all windows did since you last looked at it: waiting with its question, failed, done or still working, how long it worked, what it said last, and the files it changed.

- A click on the name goes to the session, or to the message history of one that has ended. A click on the files shows their changes. **Mark all as seen** empties the list.
- **Whole answer** shows all of what a session said last, right there, when it is more than the three lines. A finished session then counts as read, and its entry stays until you close the list.
- **Continue the 4 that failed**, over the list, tells the sessions whose turn ended with an error to go on, as after sleep or without network. They get the same word as [after a usage limit](#usage-limits), “continue” at first. One with an open question, a reached limit, text at its prompt or a message that waits is left out. What cannot be typed at once waits; **✉ 2 waiting** over the list of sessions is where you take it back. When you go on in such a session yourself, it does not get the word any more. One whose program has ended is not started again.
- In the terminal of a session, right-click and choose **Scroll to where you left off** for the last line you saw. It is there when that line is above what is on screen. It is not there when the program has cleared the screen since, or after the window was loaded again or the session moved to another one.
- One that works is there after about a minute. One that you stopped or set aside is not.
- A session counts as looked at while it is on screen and you use the window.
- When you come back after more than 10 minutes and something finished or waits, one line in the status bar offers the list, in one window only. Nothing is sent anywhere for it.

## While you are in another program

- **Notifications** — **Notify when a session needs you** and **Notify when a session finishes** in **Global settings** turn on system notifications; both are off at first. Click one to go to the session. There is none for a session you are looking at, for a muted or archived one, or for one in a project that is set aside.
- **Sound** — **Sound when a session needs you** in **Global settings** plays a short one when you are not looking at the session. It is off at first.
- **Taskbar** — The app's taskbar icon counts the sessions that need you, unless **Count on the taskbar button** is off.
- **A key and an icon** — **Key that works everywhere** and **Icon in the notification area** in **Global settings** are off at first. Click the field and press the key you want, with two of `Ctrl`, `Alt` and `Shift`, or one after F12. It works once you save. In another program it brings up the session that has waited longest for you, the next one the time after, or the quick switcher when none waits. Pressed in Switchboard, it takes you back to that program. The icon says how many sessions need you, a click on it goes to the one that has waited longest, or to the window you used last when none waits, and its menu lists the sessions that need you or work, with **New session…** and **Quit**. Closing the last window still quits the app, except on macOS.
- **A small window for answers** — **Key for a small answer window** in **Global settings** is off at first and set the same way. In any program it opens a small window on the screen with the pointer, and nothing else of Switchboard comes to the front. It shows what waits for you, the oldest first: a question with its answers as buttons, or what a finished session said last and a field for the next message. A number goes to an answer, `Enter` sends it, `Page Down` leaves a session for later, **Mark as read** takes a finished one off. The next one follows by itself; after the last it says so and closes. `Esc` or the same key closes it and gives the keyboard back to your program; a text you had not sent is there the next time, and one you are writing stays when its session goes on meanwhile. Keys count only after half a second without one, so that what you were typing elsewhere answers nothing. As in **Needs you**, nothing is typed when the question has changed or there is text at the prompt: it says so, and **Open the session** leads there. The menu of the icon opens it too.
- **Voice** — **Voice**, under **More** in the View menu, turns it on in every window. While it is on, the status bar has a button that turns it off. It reads the replies of the session on screen, and says when another one finishes or needs you, one after the other. A long reply is shortened to a summary. **Global settings** has the voice, the speed, the longest reply and what is spoken. **Mute** under **More** in the menu of a session turns off its voice and its notifications.

## Usage limits

- **Plan usage** — Click the usage in the status bar: every limit of your plan, how much is left, when it begins anew and whether it lasts at your pace; and which sessions, projects and models used most today, in five hours and in the week. The status bar says when a limit will be full before it begins anew. With **Note when a limit will be met early** in **Global settings**, on at first, a line there also tells you once it is more than 45 minutes early. Sessions that stopped at a limit are listed there and can go on by themselves when it is over.
- **What used a limit** — In **Plan usage**, click a limit, or **Last hour**, **Today**, **Five hours** or **Week**. A row of bars shows the use over time; a jump of the limit has its number over it, and a click on a bar shows the sessions that worked then. Below are the sessions, the largest first, with folder, model and how much of it was agents and workflows. The shares are estimates: tokens weighted by the price of their model and kind. What this computer cannot explain is named as **Not from this computer**: another computer, the web, the cloud or the Claude app. That takes some days of history first; in doubt the page says that it cannot be told, and use elsewhere that never stops is not seen. While Switchboard is closed nobody reads the limits, and the page says where the history has such gaps. The history is kept for 15 days with the token numbers, and **Count again** on the **Tokens** page starts it anew. With **Note when a limit rises fast** in **Global settings**, on at first, a line in the status bar names the session that most likely did it, once an hour at most. A rise that the sessions here do not explain is told five minutes later, as tokens can be written late.
- **After a usage limit** — When the limit is over, a line in the status bar says how many sessions it stopped, with **Continue all** and **Choose…**. One session gets “continue” first, and the others follow when it works. **Plan usage** is where you change that message. A session with text at its prompt or an open question gets none.
- **By itself** — To let a session go on by itself, use **Go on after** in its menu while the limit lasts, or turn on **Go on by itself after a usage limit** in **Global settings** for all of them. In **Plan usage** you tick those that stopped, or **All sessions** at once. A click on the mark in its row takes that back.
- **Stats** — **Activity** shows your usage limits and a heatmap of your activity. **Tokens** counts tokens per folder and day, per model and per session. Click a session to see how its context grew. **Count again** and **Turn off** are behind **…**.

## When the computer gets slow

**Processes** in the status bar lists the running sessions of every window with [what is still open in them](a-day-with-many-sessions.md#end-the-day), and the memory, CPU and number of processes each one uses, the heaviest first. A row opens into its processes, and **Stop** stops a session. Memory that processes share is counted in each of them; CPU is a share of the whole computer (100% is every core busy).

Beside the button stands the memory of all of them together, read every 30 seconds, and a hint when the computer has less than 10% free (not on a Mac), or a disk is nearly full.
