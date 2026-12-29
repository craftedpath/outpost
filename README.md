# Outpost

[Outpost](https://outpost.computer/) is a local-first AI workspace for Mac.
Give Outpost a Todo, choose your model, and review the work in the same place.
Your projects and chat history live on your Mac. No Outpost account required.

![Outpost showing a morning briefing with a code update and a weekly sales chart for the sample Harbor Coffee project](docs/outpost.webp)

## Architecture

- `desktop/` — Electron + Vite desktop application backed by a local SQLite workspace (`workspace.sqlite`).
- `iOS/` — Optional Expo / React Native companion app (Outpost Remote) that connects to your Mac over Wi-Fi/LAN, Tailscale, or a self-hosted Cloudflare relay (`desktop/relay-worker/`).
- `desktop/update-worker/` — Optional read-only Cloudflare Worker + R2 bucket for serving macOS auto-updates if you distribute signed builds.
- `site/` — Static Astro homepage.

## Run locally

Requires Node.js 22+ and macOS (for the Electron desktop app).

```bash
npm ci --prefix desktop
npm run desktop:dev
```

When Outpost opens, connect any AI provider you already use in **Settings > Providers** (Anthropic, OpenAI, Codex CLI, Claude Code CLI, Google / Antigravity, OpenRouter, Fireworks, or Meta). API keys and credentials stay in your local OS Keychain / Electron `safeStorage`.

## Build a local macOS app

```bash
npm run desktop:dist:mac
```

Local builds do not configure an auto-update server unless you pass `ORBIT_UPDATE_URL=https://updates.example.com` (or `ORBIT_UPDATE_DOMAIN`).

## Useful commands

```bash
npm run check              # Test and build everything, as CI does (add "-- desktop", "-- ios" or "-- site" for one part)
npm run desktop:test       # Run the desktop tests
npm run desktop:build      # Build renderer and extension bundles
npm run desktop:web        # Run the localhost browser preview (127.0.0.1:5174)
npm run desktop:dist:mac   # Package macOS .app, .dmg, and .zip
npm run site:dev           # Run the static site locally
npm run site:build         # Build the static site
```

## Optional self-hosted services

- **macOS auto-updates:** Deploy `desktop/update-worker/` to your own Cloudflare account with `npm --prefix desktop run updates:deploy -- --domain updates.example.com`, then ship releases with `ORBIT_UPDATE_URL=https://updates.example.com npm --prefix desktop run release:mac`. The site's Download for Mac button links to that server's `/download` address when `ORBIT_UPDATE_URL` (or `ORBIT_DOWNLOAD_URL`) is set at site build time.
- **Outpost Remote relay:** Direct Wi-Fi/LAN and Tailscale work without a relay. To deploy your own Cloudflare Durable Object relay, run `npm --prefix desktop run relay:deploy -- --domain relay.example.com`.
- **iOS app signing:** Set `ORBIT_IOS_BUNDLE_ID` and `ORBIT_APPLE_TEAM_ID` before running `iOS/scripts/native.rb` (and `ORBIT_APNS_TEAM_ID` / `ORBIT_APNS_TOPIC` on the Mac if using APNs push).

## Contributing

Report bugs and request features through issues. Outpost does not take pull requests. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Outpost's own code is under the [MIT license](LICENSE). Dependencies and fonts keep their own licenses. One of them, `@anthropic-ai/claude-agent-sdk`, is not open source: Anthropic's [terms](https://code.claude.com/docs/en/legal-and-compliance) cover it. Outpost does not include Claude Code; it runs the copy you install. Excalifont and Mona Sans use the SIL Open Font License.
