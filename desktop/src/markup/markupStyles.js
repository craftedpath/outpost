/**
 * Styles for the markup layer, tool rail and control bar. Hosts theme them through the
 * --markup-* custom properties (Outpost maps them to its tokens; the share page
 * maps them to its light and dark page colors).
 */
export const MARKUP_CSS = `
.outpost-markup-layer { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; z-index: 2; color: var(--markup-ink, currentColor); }
.outpost-markup-layer:focus { outline: none; }
.outpost-markup-layer.is-editing { pointer-events: auto; cursor: crosshair; touch-action: none; }
.outpost-markup-stage--editing, .outpost-markup-capture--editing { -webkit-user-select: none; user-select: none; }
.outpost-markup-capture--editing { cursor: crosshair; touch-action: none; }
.outpost-markup-capture--editing[data-markup-tool="text"] { cursor: text; }
.outpost-markup-capture--editing[data-markup-tool="eraser"] { cursor: cell; }
.outpost-markup-capture--editing ::selection { background: transparent; }
.outpost-markup-stage--editing ::selection { background: transparent; }
.outpost-markup-layer.is-editing[data-tool="text"] { cursor: text; }
.outpost-markup-layer.is-editing[data-tool="eraser"] { cursor: cell; }
.outpost-markup-hit { fill: none; stroke: transparent; pointer-events: stroke; cursor: move; }
.outpost-markup-hit--fill { fill: transparent; pointer-events: all; }
.outpost-markup-layer.is-editing .outpost-markup-hit { cursor: inherit; }
.outpost-markup-selection { fill: none; stroke: var(--markup-selection, #6965db); pointer-events: none; }
.outpost-markup-selection--member { stroke-dasharray: 3 3; opacity: .7; }
.outpost-markup-tool { position: relative; }
.outpost-markup-key { position: absolute; right: 2px; bottom: 1px; font-size: 8px; line-height: 1; color: var(--markup-muted, rgba(240,240,240,.55)); pointer-events: none; }
.outpost-markup-handle { fill: var(--markup-handle-fill, #ffffff); stroke: var(--markup-selection, #6965db); pointer-events: all; }
.outpost-markup-handle[data-handle="nw"], .outpost-markup-handle[data-handle="se"] { cursor: nwse-resize; }
.outpost-markup-handle[data-handle="ne"], .outpost-markup-handle[data-handle="sw"] { cursor: nesw-resize; }
.outpost-markup-handle[data-handle="n"], .outpost-markup-handle[data-handle="s"] { cursor: ns-resize; }
.outpost-markup-handle[data-handle="e"], .outpost-markup-handle[data-handle="w"] { cursor: ew-resize; }
.outpost-markup-handle[data-handle="start"], .outpost-markup-handle[data-handle="end"] { cursor: move; }
.outpost-markup-layer g.is-erasing { opacity: .25; }
.outpost-markup-layer g.is-editing-text { display: none; }
.outpost-markup-text { font-family: "Excalifont", "Comic Sans MS", cursive; white-space: pre; }
.outpost-markup-input { position: absolute; z-index: 3; margin: 0; padding: 0; min-width: 24px; border: 0; outline: 1px dashed color-mix(in srgb, currentColor 45%, transparent); outline-offset: 4px; border-radius: 2px; background: transparent; font-family: "Excalifont", "Comic Sans MS", cursive; line-height: 1.25; white-space: pre-wrap; overflow-wrap: anywhere; overflow: hidden; resize: none; }
.outpost-markup-rail, .outpost-markup-bar { padding: 4px; border-radius: 12px; background: var(--markup-surface, #1f1f1f); box-shadow: var(--markup-shadow, 0 8px 24px rgba(0,0,0,.28), 0 0 0 1px rgba(255,255,255,.06)); color: var(--markup-text, #f0f0f0); font-family: var(--markup-font, system-ui, sans-serif); font-size: var(--markup-font-size, 13px); line-height: 1; pointer-events: auto; }
.outpost-markup-rail { display: flex; flex-direction: column; align-items: center; gap: 2px; }
.outpost-markup-rail[hidden], .outpost-markup-bar:empty { display: none; }
.outpost-markup-rail__separator { width: 18px; height: 1px; margin: 3px 0; background: var(--markup-line, rgba(255,255,255,.12)); }
.outpost-markup-bar { display: inline-flex; align-items: center; gap: 2px; }
.outpost-markup-menu-wrap { position: relative; display: inline-flex; }
.outpost-markup-button { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-width: 30px; height: 30px; padding: 0 7px; border: 0; border-radius: 8px; background: transparent; color: inherit; font: inherit; cursor: pointer; white-space: nowrap; transition: background-color 120ms ease, color 120ms ease; }
.outpost-markup-button:hover:not(:disabled) { background: var(--markup-hover, rgba(255,255,255,.08)); }
.outpost-markup-button[aria-pressed="true"] { background: var(--markup-pressed, rgba(255,255,255,.14)); }
.outpost-markup-button:disabled { opacity: .35; cursor: default; }
.outpost-markup-button:focus-visible, .outpost-markup-swatch:focus-visible, .outpost-markup-menu__item:focus-visible { outline: 2px solid var(--markup-accent, #7aa2ff); outline-offset: 1px; }
.outpost-markup-button--text { padding: 0 10px 0 8px; }
.outpost-markup-button--text.is-old { color: var(--markup-accent, #7aa2ff); }
.outpost-markup-swatch { position: relative; width: 26px; height: 30px; padding: 0; border: 0; border-radius: 8px; background: transparent; cursor: pointer; }
.outpost-markup-swatch::after { content: ""; position: absolute; inset: 8px 6px; border-radius: 50%; background: var(--swatch); box-shadow: 0 0 0 1px var(--markup-line, rgba(255,255,255,.16)); }
.outpost-markup-swatch:hover { background: var(--markup-hover, rgba(255,255,255,.08)); }
.outpost-markup-swatch[aria-pressed="true"] { background: var(--markup-pressed, rgba(255,255,255,.14)); }
.outpost-markup-swatch[aria-pressed="true"]::after { box-shadow: 0 0 0 2px var(--markup-surface, #1f1f1f), 0 0 0 3.5px var(--swatch); }
.outpost-markup-style-trigger span { display: block; width: var(--dot); height: var(--dot); border-radius: 50%; background: var(--swatch); box-shadow: 0 0 0 1px var(--markup-line, rgba(255,255,255,.16)); }
.outpost-markup-style-row { display: flex; gap: 2px; padding: 0 6px 6px; }
.outpost-markup-menu__item:disabled { opacity: .4; cursor: default; }
.outpost-markup-menu__item:disabled:hover { background: transparent; }
.outpost-markup-size span { display: block; width: var(--dot); height: var(--dot); border-radius: 50%; background: currentColor; }
.outpost-markup-menu { position: absolute; top: calc(100% + 8px); right: 0; z-index: 5; display: grid; min-width: 232px; padding: 4px; border-radius: 12px; background: var(--markup-surface, #1f1f1f); box-shadow: var(--markup-shadow, 0 8px 24px rgba(0,0,0,.28), 0 0 0 1px rgba(255,255,255,.06)); }
.outpost-markup-menu--style { min-width: 0; }
.outpost-markup-bar.is-bottom .outpost-markup-menu { top: auto; bottom: calc(100% + 8px); }
.outpost-markup-rail .outpost-markup-menu { top: 50%; right: auto; left: calc(100% + 10px); transform: translateY(-50%); }
.outpost-markup-menu__heading { padding: 8px 10px 6px; color: var(--markup-muted, rgba(240,240,240,.6)); font-size: var(--markup-caption-size, 11px); }
.outpost-markup-menu__item { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border: 0; border-radius: 8px; background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.outpost-markup-menu__item:hover { background: var(--markup-hover, rgba(255,255,255,.08)); }
.outpost-markup-menu__copy { display: grid; gap: 4px; flex: 1; min-width: 0; }
.outpost-markup-menu__copy strong { font-weight: var(--markup-strong-weight, 600); }
.outpost-markup-menu__copy small { color: var(--markup-muted, rgba(240,240,240,.6)); font-size: var(--markup-caption-size, 11px); }
.outpost-markup-menu__check { display: inline-flex; color: var(--markup-text, #f0f0f0); }
@media (prefers-reduced-motion: reduce) { .outpost-markup-button { transition: none; } }
`;
