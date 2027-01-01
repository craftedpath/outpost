---
paths:
  - 'desktop/src/{onboarding.js,OutpostSetup.jsx,TermsNotice.jsx,SetupGalaxy.jsx,App.jsx}'
  - 'desktop/tests/onboarding.test.mjs'
---

# First-run setup

## Setup is a walk through Settings
Setup runs in the app with no account. `SETUP_STEPS` in `src/onboarding.js` is the list: provider, connect, model, Browser Use, Computer Use and its Mac permissions, one notifications question. Every step is optional, including finishing empty. Ask one question per screen and never stack a choice with its follow-up form. Do not ask for a workspace name, team size, use case or role, and do not add a search step; search is built in.

Reuse the Settings connect handlers, and refresh saved provider catalogs the way Models settings does. A successful Connect moves on by itself. Enter on a form submits it instead of skipping. Arrow keys only move between choices; Enter and Continue proceed. Form actions are outline buttons and Continue is the filled primary. Save only local completion and a snapshot of those settings. Preview at `/__qa/onboarding`.

The welcome screen says that choosing Get started or Skip setup means agreeing to the terms, with links to the terms and the privacy notice. Keep it there, name the buttons exactly as they read, and keep the links brighter than the text around them. Courts look at both when deciding whether someone agreed.

Setup saves the terms it asked about in `preferences.setup.terms`. Anyone who finished setup before `TERMS_VERSION` (`desktop/src/onboarding.js`) sees `desktop/src/TermsNotice.jsx` once over the app, and only Agree closes it. Raise `TERMS_VERSION` only when the terms in `site/src/components/legal.tsx` change in a way that matters, rewrite the notice's one line on what changed, and publish the site before the app release.

## The Browser Use step is yes or no
The onboarding Browser Use step is a Yes/No choice, matching the Settings Allow browser use toggle. Yes calls the same enable handler as Settings; No turns it off. Do not render a Connect/Disconnect form. Do not name Playwright, Chromium, or MCP in setup copy.

## Background and handoff
The background is the homepage galaxy, a low-chroma charcoal starfield. Finishing does not cut to the workspace: the chrome fades, the galaxy recedes and the desk comes into focus. Reduced motion completes at once.

## Keep the onboarding brand in the top-right
Place the logo and wordmark at the top-right of the full-window setup canvas, clear of the macOS traffic lights. In setup QA, keep the Preview badge immediately to its left; preserve the centered question content and bottom-right actions.

## Finish setup at the product level
The final onboarding action enters Outpost as a whole. Do not name Today or another workspace destination in the final CTA or ready-state copy.
