import anthropic from "./assets/providers/anthropic.svg";
import antigravity from "./assets/providers/antigravity.svg";
import claude from "./assets/providers/claude.svg";
import codex from "./assets/providers/codex.svg";
import fireworks from "./assets/providers/fireworks.svg";
import grokBuild from "./assets/providers/grok-build.svg";
import meta from "./assets/providers/meta.svg";
import openrouter from "./assets/providers/openrouter.svg";

export const PROVIDER_ICONS = {
  "openai-codex": codex,
  openai: codex,
  anthropic,
  "claude-code": claude,
  google: antigravity,
  "google-antigravity": antigravity,
  "grok-build": grokBuild,
  meta,
  fireworks,
  openrouter,
  // Legacy ids from saved workspaces.
  codex,
  cursor: codex,
  antigravity,
  "meta-ai": meta,
};
