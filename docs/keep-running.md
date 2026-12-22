# Keeping sessions over a quit or an update

Today a quit of Switchboard ends every session. The next start offers to resume them: the conversation comes back, the turn under way does not. Three ways to deal with that.

What is said about Claude Code comes from `claude --help` of 2.1.355 on Linux, its changelog and its [agent view page](https://code.claude.com/docs/en/agent-view). Agent view is a research preview. Lines marked *(to try)* have not been seen running.

## 1. Claude Code's own background sessions (recommended)

`claude --bg --resume <id>` continues a conversation in Claude Code's background service under the same id. `claude attach <short id>` shows it in a terminal, and closing that terminal leaves it running. `claude agents --json` lists the sessions, `claude stop <short id>` ends one.

| | Quit or update of Switchboard | Log out, sleep, shut down |
|---|---|---|
| Windows | The session is no part of the app. Whether the service outlives the terminal that started it: *(to try)*. | Sleep is fine. Shutting down ends the sessions. Logging out: *(to try)*. |
| macOS | Goes on. The service asks for access to Desktop, Documents and the local network by itself. | The same. Logging out can cost the sign-in until `claude agents` is opened again. |
| Linux | Goes on. | The same. A system set to end a user's programs at log-out ends these too. |

**What can go wrong**
- **Nobody sees it, and it costs.** It uses the plan like any other session. Its row now says that it works or asks, but only while Switchboard is open. After an hour without work the service can end the process; the conversation stays.
- **Two owners.** Claude Code refuses to resume a session that runs in the background, or starts a copy. Switchboard asks before it opens one twice.
- **Files in use.** None of Switchboard's: the program that runs is `claude`. Claude Code moves idle sessions to its own new version by itself.

**What is lost**
- The move itself stops the terminal first, so a turn under way is cut off. Typing `/background` in the session keeps the turn, but the app would have to type it.
- An attached session is always drawn full screen: no scrollback of the terminal. It has no link to the app's file panel (`--ide`).
- A session started with `--bg` moves into a git worktree before it edits, unless `worktree.bgIsolation` is `"none"`. Whether a resumed one does too: *(to try)*.
- It does nothing for plain terminals and tasks.
- It needs a recent version, and an administrator can turn it off (`disableAgentView`).

**Effort: small to medium.** The list, the mark, the question and the attach exist. Missing: the choice at the quit, the move with an answer for each session that fails, and attaching again at the start.

## 2. A keeper process that owns the terminals

A second program of ours starts the terminals and stays. The windows connect to it over a pipe or socket.

| | Quit | Update of Switchboard |
|---|---|---|
| Windows | Works if the keeper holds the consoles (ConPTY) and is no child that ends with the app. | The hard case: a keeper that runs from the install folder keeps `electron.exe` and the node-pty files in use, and the installer fails or ends it. It has to run from a copy elsewhere. |
| macOS | Works. | The app is replaced under a running keeper, which must not load anything from it later. |
| Linux | Works. | The same. An AppImage stays mounted while the keeper runs from it. |

**What can go wrong.** Everything goes on unseen, also plain terminals and dev servers, with nothing but the app to find it. Old keeper and new app have to understand each other after every update. A keeper that crashes takes all sessions with it, and one that hangs has to be found and ended by hand. Two keepers, or a keeper and a resumed session, write one transcript. The pipe takes keystrokes, so it must be closed to other users.

**What is lost.** Nothing of a session: the turn, the screen and plain terminals all stay. A shutdown still ends everything.

**Effort: large.** Start, input, size, output, status, exit and quit of a terminal are all in main today, with many repairs for Windows. All of it moves behind a protocol that then has to stay compatible.

## 3. Nothing but resume (today)

The same on all three systems. No unseen session, one owner, no file in use. Lost: the turn under way, commands and helpers it had started, plain terminals and tasks. The question before a quit names what would stop. **Effort: none.**

## Recommendation

**The first way, as a choice and never by itself.** Claude Code maintains the difficult part, on all three systems, and the sessions can also be reached without Switchboard. The keeper gives more, but its worst case is an update on Windows, which is where this app is used most. Until the choice exists, resume stays as it is.

The order I would build it in:
1. On Windows, try what is marked above, with sessions that may be lost.
2. A command for one session, "Continue in the background". It shows whether the move is good enough.
3. In the question before a quit, "Keep them running" beside "Stop them and quit". The next start attaches to them.

**For the owner to decide:** whether sessions may go on, and cost, with no window open; and whether full screen without scrollback is acceptable.

## What the app does already

- A session in the background service has the mark `background` in its row, with `works` or `asks` when it does. This comes from the files Claude Code keeps in `~/.claude/sessions`. Nothing polls.
- A click asks `claude agents --json` for the short id and offers **Attach**. A version that does not know this gives no id, and then only the messages are offered.
- A session sent to the background from a terminal in Switchboard keeps its mark when that terminal has ended.
- Not marked: a background session whose process the service has ended to save memory. A click resumes it as usual.
- Not right yet: the question before a quit also names a session that is only attached. The quit closes its view, and the session goes on. Changing that belongs to step 3.
