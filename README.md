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

Requires Node.js 22.13+ and macOS (for the Electron desktop app).

```bash
npm ci --prefix desktop
npm run desktop:dev
```

When Outpost opens, connect any AI provider you already use in **Settings > Providers** (Anthropic, OpenAI, Codex CLI, Claude Code CLI, Grok Build, Google / Antigravity, OpenRouter, Fireworks, or Meta). API keys and credentials stay in your local OS Keychain / Electron `safeStorage`.

For **Grok Build**, sign in through your browser or enter a personal API key with CLI and SDK access. Outpost lists the models available to your account. Your plan's limits and charges apply. Grok Build runs locally on your Mac and sends prompts to the provider. Disconnecting removes the key from Outpost. To revoke the key, use your provider's account settings.

## Build a local macOS app

```bash
npm run desktop:dist:mac
```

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

## Outpost Remote

The iPhone app connects directly to your Mac over Wi-Fi or Tailscale.
To host your own relay, run `npm --prefix desktop run relay:deploy -- --domain relay.example.com`.

## Contributing

Report bugs and request features through issues. Outpost does not take pull requests. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Outpost's own code is under the [MIT license](LICENSE). Dependencies and fonts keep their own licenses. Anthropic's [terms](https://code.claude.com/docs/en/legal-and-compliance) cover the proprietary `@anthropic-ai/claude-agent-sdk`. Outpost runs the copy of Claude Code you install. Grok Build uses `@cursor/sdk` under [Cursor's terms](https://cursor.com/terms-of-service). Excalifont and Mona Sans use the SIL Open Font License.
