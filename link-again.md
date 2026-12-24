# Job: the lost link of a session comes back without stopping it

Branch: claude/link-again, from origin/integ/features-later.

## What is wrong
A session that keeps running while the app is closed loses the connection of its Claude Code to the app's IDE server (mcp-bridge.js: startMcpServer, takeBackMcpServer, RECONNECT_MS, setLost, 'mcp-lost'). When the app was away for about a minute, Claude Code does not connect again by itself. The header then says "No IDE emulation" (public/file-panel.js: addMcpToggle, updateMcpIndicator), and its title says that the session has to be stopped and opened again. It does not have to be.

## Measured on 2026-12-23 with the real Claude Code 2.1.358 on Windows 11
- An idle session whose server was away for 90 s did not connect again in the 45 s after the server was back. One whose server was away for 20 s did not either. On the same day a session had connected again after 74 s: so nobody can rely on it.
- The line `/mcp reconnect ide` and Enter, typed at the empty prompt: the connection was there in less than a second (a new connection and "initialize" on the same port with the same token), and the session shows "Reconnected to ide". It asks no model and uses nothing.
- What it says when it fails was not seen. Do not claim it.

## What to build
1. The indicator becomes a real button, "Connect again" (its title: what is missing now, and that a click asks Claude Code to connect again, by typing /mcp reconnect ide into the session). It types only through the one way that this app has for commands, with all its looks (an empty prompt that is seen on the screen, no turn under way, nobody else typing, a draft of the user stays): read how the model and the effort are switched (public/model-choice.js, public/message-all-delivery.js, session-turns, plan-use.js) and use that; write no second way. Where it cannot type now, it says why in the same place as the others do.
2. Once the connection is there (mcp-bridge.js, 'connection' and "initialize"), 'lost' is over and the button goes. Look whether a connection that comes after "did not connect again" does that today: write that test first. When it does not come within some seconds, the button is there again and says that it did not work, and then what the title says today: stop the session and open it again.
3. By itself, in a commit of its own that can be left out: after a restart of the app a session that did not connect again gets the line once by itself, when it is idle and its empty prompt is seen, never while it works or asks something, never twice. When its turn ends later, then. Put it behind a setting beside "IDE emulation", and leave it OFF by default: the owner decides whether it is on.
4. Also check the words elsewhere that say one must stop the session (docs/*.md, Help). Correct them.

## Tests
Unit tests for each path, first red. An app check in scripts/smoke with the stand-in of Claude (scripts/smoke/claude-standin.js): it learns `/mcp reconnect ide` (it connects to the server of its lock file, or refuses when told to), the app is closed for a while with "Keep sessions running" on, and started again: the button is there, a click brings the link back, and a diff opens in the app afterwards. Also: a draft in the prompt is not lost, a session that works is not typed into. Put it into the set where the checks of keeping sessions are. Then the whole node suite, and the app checks of all sets that touch the header, the file panel and kept sessions.

The rules in common.md hold. The header must stay calm: no new button while all is well, nothing over the terminal, no new entry in the View menu.
