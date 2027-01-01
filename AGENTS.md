# Outpost

- `desktop/`: the Electron/Vite Mac app, with its own `package.json`, tests and `AGENTS.md`. Read that file before desktop work.
- `iOS/`: the iPhone app. It talks only to the desktop app, over LAN, Tailscale or a self-hosted relay.
- `site/`: the static Astro homepage, a Cloudflare Worker with no forms, accounts or backend.

Run commands from the root with `desktop:*` and `site:*`, or from each folder. One Git history, no nested repositories.

## The name
The apps were called Orbit until December 2026. Everything a person reads says Outpost. Identifiers keep `orbit`, because saved data, Keychain items, macOS permissions, phone pairings and installed copies depend on them: the bundle ids, `Application Support/Orbit`, `app.setName`, `orbit://`, `ORBIT_*`, and the Xcode project. Since 0.17.0 the tools, built-in skills and home folder (`~/.outpost`) use `outpost`, and saved rules, skill calls and transcripts with the former names still work. The website is at outpost.computer, and orbt.me redirects there. Installed apps still use `updates.orbt.me` and `relay.orbt.me`, so keep that domain and those addresses. See `desktop/docs/decisions/release-and-updates.md`.

## Checking work
`npm run check` from the root runs the tests and builds for all three parts, the same command CI runs. Pass a part to run only that one, such as `npm run check -- desktop`. To see a change in the running app, follow `.agents/skills/verify/SKILL.md`. Reviews follow `REVIEW.md`.

## Privacy
Treat every change as public, including comments, decision notes, tests, screenshots and commit messages.
Describe the behavior and the technical reason for it. Leave out who requested it, personal preferences, private apps, recordings and conversations.
Use invented examples, `example.com` addresses and paths like `/Users/me`. Never copy real client or project names, account IDs or workspace data into examples.
Before committing, review the diff and new files for private details and run `node --test desktop/tests/repository-privacy.test.mjs`.
Keep any extra names to check in Git's local `info/outpost-private-terms` file, one per line. Never add the list to source control.

## Rules
Before editing, open `.ai/rules/index.md` and read the rule files whose globs match the paths you will touch. If a rule and the code disagree, trust the code and fix the rule in the same change.

## Architecture
- Outpost is local-first with no Outpost server and no sign-in. Workspace databases, records, Projects, Todos, memory and skills live in `workspace.sqlite`, through `desktop/electron/workspace-providers/local-sqlite.mjs`. Agents reach the same data through the stdio bridge `local-mcp-server.mjs`. Do not add a remote dependency.
- The engine knows only object types, properties, records, relations, views, layouts, actions, events and capability bindings. Client, Service, Work, Document, Form and similar are editable definitions in the default template, so never hardcode a business noun.
- People, validation, views and MCP tools all read the same live schema. Agents infer a property's meaning from its name, type and description. Use a capability binding when behavior needs an explicit contract, not a semantic-role field.

## Product language and database UI
- Say Database, Property, Layout and Relation. Name rows with the database's own singular and plural, never "pages" or "items". Object type, record, schema and capability are internal terms.
- Each database has one built-in view. No custom views, Views tab or Automations section.
- Public access and form submissions go in General settings, other capability options in the section they affect, and agent behavior in one Agent section.
- Layout settings show active sections as plain reorderable rows and available ones in a compact grid. Record details render only the enabled sections, in saved order. Do not offer a section whose content does not exist yet.
- Generate slugs, keys and icon names without showing them. Rows are created and opened in a modal on the database list.
