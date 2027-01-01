# Outpost Desktop

Electron main process in `electron/`, React UI in `src/`, bundled agent skills in `.outpost/skills/`. The repo-wide rules are in `../AGENTS.md`.

## Working here
- The dev server is `npm run dev` on `127.0.0.1:5174` and fails if that port is taken, which usually means a stale checkout is still running. Start it and open the preview yourself.
- `npm run check -- desktop` from the repo root runs every test and the build. While working, run `node --test tests/<file>.test.mjs`. `npm run test:window` runs the tests that open real Electron windows, which CI skips; run it after changing windows, the preload or the browser pane, and ask first, because it can take keyboard focus from the user.
- `npm run benchmark` measures the app's memory, CPU and speed in the real app on a scratch profile and compares them with this Mac's saved baseline. Run it before and after a performance change, with nothing heavy running. The options are at the top of `scripts/benchmark-app.mjs`.
- Every change to the app bumps the version once per session, in `package.json` and both root `version` fields of `package-lock.json`: patch for fixes, minor for features or visible changes. Never reuse or lower a version, and say the new one in the wrap-up. The updater only offers higher versions.
- QA pages, fixtures and design notes go in the git-ignored `__qa/` folder (pages in `__qa/src/`, registered in `__qa/pages.js`), never in `src/` or `tests/`.
- When building from a chosen mock, the mock is the source of truth for layout, density, type, color and copy.

## UI rules that apply everywhere
- Use the tokens in `src/styles.css` for type, weight, radius, color and elevation. No raw px font sizes, radii or hex values. `tests/ui-ratchet.test.mjs` caps them.
- Reuse `Button`, `ComposerToolbarButton`, `PopupSurface`, `AppHeader`, `SettingRow` and `SettingsGroupHeading` before writing a new component.
- `--accent` marks unread and similar state, not decoration. Controls stay where they are when state changes. Respect reduced motion.
- Outpost is one agent. Do not bring back teammates, handoffs or team chats. User-facing copy never says OrbitOS.

## Design decisions
Settled decisions, with the reasons and the QA page each was chosen on, are in `docs/decisions/`. Before changing an area, read its file. Record new lasting decisions there, not here.

| Area | File |
| --- | --- |
| Agent, Work, threads, run lifecycle, workspace tools | `agent-and-threads.md` |
| Skills, memory, plugins, MCP connectors, Composio | `skills-memory-plugins.md` |
| Schedules page, editor and runs | `schedules.md` |
| Canvases and markup | `canvases.md` |
| Type, color, radius, motion, menus, UI scoring | `design-system.md` |
| Sidebar pages, header, sidebar, folder picker | `shell-and-sidebar.md` |
| Today, Projects, databases, row editors | `today-and-projects.md` |
| Transcript, activity, scrolling, images, goals, reply buttons | `chat.md` |
| Tool permissions and decision cards | `permissions-and-prompts.md` |
| Composer, queue, steering, mentions, suggestions | `composer-and-queue.md` |
| Dictation: composer wave, floating strip, native helper, speech models | `dictation.md` |
| Providers, model pickers, fallback, usage | `models-and-usage.md` |
| Settings pages | `settings.md` |
| First-run setup | `onboarding.md` |
| Side panel, terminal, Changes, Git, worktrees | `side-panel-and-git.md` |
| Browser, extensions, downloads, browser use | `browser.md` |
| iPhone sync | `remote-iphone.md` |
| Mac releases and updates | `release-and-updates.md` |

Some entries predate the current app. Where one mentions teammates, Core or canvas publishing, the feature is retired. If two entries conflict, trust the code, then the more recent decision, and fix the entry you touched.
