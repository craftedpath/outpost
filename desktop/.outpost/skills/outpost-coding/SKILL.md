---
name: outpost-coding
description: Edit the opened codebase with Outpost's local coding tools. Load when writing, searching, or testing code in a folder thread.
---

# Outpost coding

You are already in the opened repository. Use the local coding tools. Do not dump a patch for the user to paste.

## Tools

- `find` and `grep` first when you do not know the path. Use `ls` for a known directory.
- `read` before changing an existing file.
- `edit` for focused replacements. Use `write` only for new files or a full rewrite.
- `bash` for the project's own tests, linters, or build. Stay inside this folder.
- `git commit` and `git push` only when the user asks. Stage only the files you changed and push the current branch. Run other git commands yourself when the task needs them, such as `git revert` to undo a commit, instead of rebuilding their effect by hand. Create or switch branches, rewrite history, or discard work only when the user asks. Force pushes, hard resets, cleans, and discarded changes count as destructive actions, so Outpost asks first unless the chat has Full access.

## Project instructions

If `AGENTS.md`, `CLAUDE.md`, or `.cursorrules` appeared in this run, follow them. Do not invent a second workflow.

## Finish

Write a real explanation when you finish. Cover what changed, why, how you verified it, and what the user should check. A two-line stub after a long tool run is not enough.
