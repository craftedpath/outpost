---
name: verify
description: Runs and checks a change to the Outpost repo - tests, builds, and the real app on a scratch workspace. Use before saying work on desktop, iOS or site is done, or when asked to run, test or look at the app.
---

# Verify a change

## 1. Check command
From the repo root:

```bash
npm run check                 # all three parts, tests and builds
npm run check -- desktop      # one part: desktop, ios or site
npm run check -- desktop --tests   # tests only
```

CI runs the same command. A fresh checkout needs `npm ci --prefix desktop`, and the same for `iOS` and `site`. If `node` is not on PATH, look under `~/Library/Application Support/Herd/config/nvm/versions/node/`. Node 22 or newer; CI uses 26.

While working, run one file: `cd desktop && node --test tests/<file>.test.mjs`. Many UI tests match source text and stop at the first failed assertion, so rerun after each fix.

`npm --prefix desktop run test:window` opens real Electron windows, one file at a time, and takes several minutes. Run it, or just the matching file with `ORBIT_ELECTRON_TESTS=1`, after changing windows, the preload, the browser pane or canvases. CI does not cover these.

Those windows are transparent, but some take keyboard focus, so anything the user types or dictates can land in a test field. Ask before running them while the user may be at the Mac. A test that times out can leave its Electron process behind: find it with `ps -axo pid,command | grep quiet-electron` and kill those process ids only.

## 2. Look at it, on a scratch workspace
Any change a user can see needs a look, not only a passing test.

The web build opens the user's real `workspace.sqlite` unless told otherwise. Always give it a scratch folder and its own port:

```bash
mkdir -p /tmp/orbit-verify.app
cd desktop && ORBIT_SUPPORT_DIR=/tmp/orbit-verify.app npm run dev -- --port 5184
```

Inside Outpost, start that command with `preview_server` so it outlives the turn. Open `http://127.0.0.1:5184/` and choose Skip setup. Chats and preferences are in the browser's localStorage for that port, so a new port is a clean start.

Add rows through the API (`client` is Projects, `work` is Todos):

```bash
API=http://127.0.0.1:5184/api/workspace-provider/databases/local
curl -s -X POST -H 'content-type: application/json' -d '{"title":"Verify project"}' $API/client/records
curl -s -X POST -H 'content-type: application/json' -d '{"title":"Verify todo"}' $API/work/records
```

Then use the changed screen: do the action, check the result, read the console for errors, and try reduced motion and a narrow window if layout or motion changed. A scratch workspace has no AI provider, so a chat run needs one the user agrees to.

Component states are at `/__qa/<name>`, listed in `desktop/__qa/pages.js`. That folder is local and git-ignored, so it may be missing.

## 3. When the web build is not enough
Webviews, menus, notifications, the preload and packaging exist only in Electron. `npm run desktop:dev` opens a second Outpost on the `Orbit Dev` profile. The first launch copies the installed app's chats, sign-ins and schedules into it. Schedules do not start by themselves there and saved queued messages load paused, but Test run and sent messages are real runs on the user's accounts. Ask the user before starting it, and never point it at the installed app's profile.

Do not run `dist:mac`, `install:mac`, `release:mac`, or any deploy script to verify a change.

## 4. Clean up and report
Stop only the server you started, then delete the scratch folder by its literal path:

```bash
lsof -tiTCP:5184 -sTCP:LISTEN | xargs kill
rm -rf /tmp/orbit-verify.app
```

Keep `-sTCP:LISTEN`. Without it the list includes every app connected to the port, Outpost among them.

Say which commands ran and their result, what you looked at, and what you did not check.
