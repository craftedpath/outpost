# Outpost Desktop

Local-first Electron desktop app for Outpost. Workspaces, Projects, Todos, memory, and skills are stored locally in `workspace.sqlite` in Electron's `userData` directory.

## Run in development

From the repository root:

```bash
npm ci --prefix desktop
npm run desktop:dev
```

For the browser-only dev server (`http://127.0.0.1:5174`):

```bash
npm run desktop:web
```

## Packaging and testing

```bash
npm run check -- desktop   # Run the tests and builds, as CI does
npm run desktop:test       # Run the tests only
npm run desktop:build      # Build Vite renderer and Chrome sidepanel extension
npm run desktop:dist:mac   # Package macOS app (updates from ORBIT_UPDATE_URL or the address saved in Keychain, if any)
```

## Optional macOS auto-updates

A build only checks for updates when it was packaged with an update server address. To enable auto-updates against your own Cloudflare Worker (`update-worker/`), set `ORBIT_UPDATE_URL=https://updates.example.com` when running `dist:mac`, `install:mac`, or `release:mac`. See `update-worker/README.md` for deployment details.
