# Scheduled tasks

A scheduled task is a saved prompt and a time. When the time comes, Switchboard starts a session with that prompt. It never takes the screen from the session you are in.

## Making one

Choose **New scheduled task…** under **More** in the menu of a folder in the Sessions tab, or of a project. Once a project has one, they are all behind **Scheduled tasks** there. A task can run every 15 or 30 minutes, every hour, every day, on weekdays or every week. **Session settings** in the dialog can differ from those of the folder.

Switchboard has to be running, also with **Keep sessions running when Switchboard closes**: that lets a run that has started go on, and starts none. **Catch up on missed runs** in the dialog runs a task once afterwards when it was due while Switchboard was closed or the computer slept.

## What became of the runs

**Scheduled tasks** under **More** in the View menu, **All scheduled tasks** in the menu of the clock, or **Scheduled tasks and their last runs** in the quick switcher, shows for each task its last run, its next one, and its last 20 runs:

- starting, or still at work
- finished, with the first line of the reply
- needs you
- stopped
- not started, and why
- missed, because Switchboard was not running or the computer slept; **Make up for it** starts it now

## Times that are left out

- A task starts one session at a time. A time that comes while its last run is still at work is left out, and the list says so.
- When the clock is put forward in spring, a time in the skipped hour runs right after it. When it is put back, a time that has already run is left out.
- A task of a project or track that is marked as done waits until that is opened again.

## Turning them off

**Turn off** in the menu of a task keeps it and does not run it. **Delete…** asks, because its prompt is nowhere else. [Undo](finding-sessions.md#undo) brings the task back until the window closes. It does not make up for runs that were due in between. **Stop scheduled tasks** is in the status bar once there is one. After it no scheduled task starts, after a restart either, until you press **Resume**. A session that a task has already started goes on: stop it like any other. The tasks from `.vscode/tasks.json` are not meant here.
