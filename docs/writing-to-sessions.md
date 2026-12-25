# Writing to sessions

## Put a text you use often at the prompt

`Ctrl+Shift+E`, or **Saved prompts** in the status bar, lists texts you use often. `Enter` or a click puts one at the prompt of the session on screen, `Ctrl+Enter` sends it too. Nothing is typed while the session works or asks something. Without a Claude session on screen the list to edit opens instead.

- **Edit list…** is where you add, sort, import and export them, for all folders or for one.
- `{project}`, `{folder}`, `{branch}`, `{date}` and `{clipboard}` are filled in. `{?Which file?}` asks you first.
- The **+** menu, the New session dialog and the scheduled task dialog offer the same list.

### Commands, skills and agents

The same list has what can be typed into the session on screen: the commands of Claude Code, and the commands, skills and agents of you, of the project and of the plugins that are on, each with its description.

Any word of it finds one. `/` shows only commands and skills, `@` only agents. `Enter` puts it at the prompt if nothing stands there and no question is open, and never sends it.

The files are read each time the list opens. The commands of Claude Code itself come from its documentation of December 2026, so another version may not know each of them.

## Name files and commands while you type

In the New session field, the first message of the New session dialog, a saved prompt you edit, **Several attempts**, **Next messages** and **Message all sessions**:

- `@` lists the files and folders of the folder the text is for. A few letters of the name are enough, what was changed last comes first, and ignored files are left out.
- `/` at the very start lists the commands and skills of Claude Code, of you and of that folder. A message to all sessions cannot be a command, so not there.
- `Up` and `Down` choose, `Enter` takes one and sends nothing, `Tab` goes into a folder.
- Files pasted or dropped there become `@path`.

## Write ahead: Next messages

**Next messages…** holds a list of messages for one session: up to 50, each with up to 20,000 characters. It is behind **…** in the terminal header, under **More** in the menu of a session, and in the quick switcher. **Next** in the header counts what waits.

The first goes when the running turn has ended and the prompt is empty, the next when the turn after that has ended, and so on, also while another session is on screen. What you type while Claude works is mixed into the running turn; this list is for what comes after it.

- The list pauses, and says why, when a turn is stopped with `Esc` or `Ctrl+C`, ends with an error or at a usage limit, when the session ends, and when it gets a new ID, by `/clear` or **Continue in new session** for example.
- It outlasts a restart of the app and is paused then too: only **Go on** starts it again.
- **Send now** sends one message out of its turn. It waits for the running turn, but not for a workflow or an agent that goes on after it. The list waits for those too.
- The last three that were sent stay listed with their time.

## Write to all of them

`Ctrl+Shift+Y`, or **Message all sessions…** beside the **+**, sends one text to all running Claude sessions of all windows, or to the ones you leave ticked. Each gets it when it can be typed safely:

- A session that works gets it at once, and Claude Code takes it up as a message you type meanwhile.
- One that asks something gets it after your answer.
- One with text at its prompt gets it after that text is gone.

Until then **✉ 2 waiting** over the list of sessions counts them. A click shows what became of each copy, and **Cancel** takes back one that still waits. What still waits when you quit is not sent later.

A text that starts with `/`, `!`, `#` or `&`, or is only `exit` or `quit`, is not sent. Nor is one with more than 2,000 characters, one without a word, or one that ends in a backslash.

## Run a command that Claude suggests

When Claude suggests a command such as `! gcloud auth login`, it is a link in the terminal. A click puts it at the prompt and does not send it: read it, then press `Enter`. `Ctrl+click` sends it too, if it stands on one row.

**Put the suggested command at the prompt** in the quick switcher does the same with the keyboard. In the message history, code blocks of a shell language have a **Put at the prompt** button. A command with several lines or hidden characters is refused, and a note says why.

For any other command in an answer, or one that has to run beside the session, select it, right-click and choose **Put into a new terminal**. A terminal opens in the folder of the session with the command at its prompt; `Enter` runs it. The entry is there only for one line without hidden characters. When the shell asks something before its prompt, such as "Update now? [y/n]", the command is not put there and a note says so. For a suggested `!` command under the pointer you need not select anything.

## Put a file or some of its lines at the prompt

**Put at the prompt**, behind **…** over the file beside a terminal and in the menu of its tab, puts the path of the file there and leaves the keyboard in the terminal. When lines are selected in the file, their numbers go along: `"C:\work\app.js" lines 12 to 14`. Nothing is sent. The numbers are left out while the file has text that is not saved. In the list of files it is there for the folder.

**Put at the prompt of**, below it, does the same for any other running session, also one of another window. That one comes on screen.

## A message went to the wrong session

Right-click in the terminal it went to and choose **Take my last message to**, then the right session. That one comes on screen, in its own window, with the whole message at its prompt; `Enter` sends it. Pictures do not go along. When nothing can be typed there now, because it works for example, the message is in the clipboard.

While the turn that began with the message still runs, the entry says **Stop, and take my last message to**, and the turn is stopped as with `Esc` once the message stands at the other prompt. What it did until then stays, and so does the message in the conversation there. When the message cannot be put there, or the turn is no longer the one that began with it, nothing is stopped, and the note says why. A message that you typed while Claude was at something else stops nothing.

## Give an answer to another session

One session has planned, and another is to build it: right-click in the terminal of the first and choose **Take its last answer to**.

- **A running session** comes on screen, in its own window, with the whole answer at its prompt. The first line there says which session it is from, in which folder that one works, and that Claude wrote it and not you. Write below it what is to be done, and send it. When nothing can be typed there now, the answer is in the clipboard.
- **New session…** opens the field for a new session with the same text and the folder in it. Write below it what is to be done, then press `Enter`.

It is what Claude wrote last in its last turn, as Markdown, also what has left the screen. The entry is not there while text is selected, while the session works or asks something, when its turn has failed, and before its first turn. When its last turn was stopped, or did not come to an end, the text and the note say so: these are its last words, not an answer. When it said nothing in that turn, nothing is taken; an answer from before is in the message history. For a part of an answer, select it and choose **Put at the prompt of**.

To have the work itself looked at, use [Have it reviewed by…](reviewing-changes.md#one-session-changed-files)

## Keep a decision, or what is left for tomorrow

Select text of an answer in the terminal of a session, right-click and choose **Keep in**:

- **CLAUDE.md of this folder** opens that file beside the terminal, with the text at its end. Read it, change it, and save it with `Ctrl+S`; until then nothing is on the disk. Claude reads the file when a session starts. Tell the sessions that run already with **Message all sessions**. In a worktree it is the file of that worktree, so the others get it with a merge.
- **Todos of** a project adds each point of a list as a todo, or other text as one. Points that are ticked as done are left out. **Show** in the status bar leads there, and in the morning you can start a session on one. It is there when the folder of the session belongs to a project.

What cannot be seen in the terminal is left out, and so is the frame of a box. A folder without a `CLAUDE.md` gets none by this: type `/init` in the session.

## Copy, paste and search in a terminal

A right-click, or `Shift+F10`, offers what can be done now: copy, copy without the line breaks a program made at the edge, paste, find, search the selection in all sessions, open the link or file under the pointer, put the selection at the prompt of another session in this window, select all, scroll to the end, save a report on the display, and clear the scrollback.

A program that uses the mouse gets the right-click itself, and with `Shift` held nothing opens. The keys work there too.

## Change the model or the effort

A button in the terminal header says which model and effort a session uses. A click changes them: choose a model, each with its version (`Opus 5.6`), an older one under **Other versions**, or type a name. It is also:

- under **More** in the menu of a running session (on a card of the grid, behind **…** or a right-click)
- in the quick switcher (`Model: Opus 5.6`)
- in **Message all sessions**, for the ticked ones

Switchboard types `/model` or `/effort` for you, only at an empty prompt. While the session works the choice waits until its turn has ended, and the same menu takes it back. A workflow or an agent that goes on in the background after the turn does not hold it up, nor **Hand off**, **Update** and **Ultracode**: Switchboard reads in the transcript that the turn has ended. After an Enter that begins no turn, in a menu for example, they wait two minutes to be certain. Then it says whether Claude Code took it.

The versions come from what you have used and from a list Claude Code keeps on this computer. The newest is typed by its short name (`/model opus`), so new sessions go on to the next version when it comes out; the button shows what Claude Code answered.

Claude Code keeps the choice as the default for new sessions too, except **Max**. The effort is shown only when it was chosen at the start of the session or with `/effort` since.

## Use a session from the browser or phone

**Turn on Remote Control** under **More** in the menu of a session, or in the quick switcher, puts `/remote-control` at its prompt; `Enter` sends it. While Claude Code shows the session as connected, its row and the terminal header have a mark, and the menus offer **Open in the browser** and **Copy link**.

Newer versions of Claude Code say themselves that they are connected. With an older one the mark is read from the line under the input box, within some seconds and while the session does not work. In its fullscreen mode that line is not there, so no mark is shown.

## What you typed and did not send

A text that you typed and did not send or save is there again when you open its place again: after `Escape`, a reload, a closed window, a quit or a power failure, which costs at most the last second. The field says that you typed it before. That goes for

- the first message of a new session, several attempts and a cloud session, next messages, **Message all**, and the small window for answers
- a saved prompt and the values you fill into one, a scheduled task, and a new todo
- the message of a commit or a merge, and the title and text of a pull request
- a file you edited and did not save: open it again. The file on the disk stays as it was until you save. One of more than about 250,000 letters is kept over a reload, not over a quit.

It is kept on this computer only, and goes when the text is sent or saved, or when you choose **Discard**. Each window has its own; what a closed window had, the next one that opens the place gets. What nobody opened again in 90 days is deleted.

A text with what looks like a password or a key is not written to the disk, and neither is a file such as `.env`. It outlives a reload and its window, not a quit: the question before a quit names it. What you change in **Settings** and in **New project** is kept nowhere, so the question names these too.

A text at the prompt of a session belongs to Claude Code, and ends with the session. **Stop** and the question before a quit say so when there is one.
