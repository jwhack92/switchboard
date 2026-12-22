# claude/paste-picture: pictures and files into a session
Start from origin/integ/features, not integ/next.
On Windows a screenshot in the clipboard cannot be pasted into Claude Code with Ctrl+V in this app: nothing happens. Claude Code itself takes a picture from the clipboard with Alt+V on Windows and Ctrl+V on macOS and Linux (confirm in its public documentation).
1. Ctrl+V in a terminal with a Claude session: when the clipboard holds a picture and no text, send the key Claude Code wants for it. With text in the clipboard paste as today; with both, text wins. Check the bracketed paste path and the right-click paste, and the keys in public/terminal-*.js.
2. In a plain terminal, and in a session that runs in WSL or over SSH, that key does nothing useful: there save the picture as a file in a folder of the app for pasted pictures, and paste its path (translated for WSL), with a short notice. Files older than 14 days in that folder are removed at start, and only files this app made there.
3. Files copied in the file manager, and files dropped on a terminal: their paths are pasted, quoted for the shell of that session, several separated by spaces, never followed by Enter. See what exists already and complete it.
4. A very large picture, a clipboard held by another program and an unreadable format each give a short reason.
Nothing is typed into a session that shows a question: public/prompt-screen.js knows how to tell.
