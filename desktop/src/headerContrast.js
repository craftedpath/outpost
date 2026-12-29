const FOREGROUND_SELECTOR = "button, a, input, textarea, select, label, span, strong, small, h1, h2, h3, svg";
const DECORATION_SELECTOR = ".app-header__fade, .sr-only, .catalog-plugin-icon, .workspace-header__change-stats";
const SAMPLE_POSITIONS = [0.22, 0.78];
const HEADER_MUTATION_ATTRIBUTES = ["class", "style", "hidden", "aria-hidden", "aria-selected", "aria-expanded"];

export function parseHeaderColor(value) {
  const rgb = value.match(/^rgba?\(([^)]+)\)$/);
  const srgb = value.match(/^color\(srgb ([^)]+)\)$/);
  if (!rgb && !srgb) return null;
  const values = (rgb || srgb)[1].split(/[,\s/]+/).filter(Boolean).map(Number);
  if (values.length < 3 || values.some((part) => !Number.isFinite(part))) return null;
  const scale = srgb ? 1 : 255;
  return [...values.slice(0, 3).map((part) => Math.min(1, Math.max(0, part / scale))), values[3] ?? 1];
}

export function compositeHeaderBackground(colors) {
  const result = [0, 0, 0];
  let remaining = 1;
  for (const color of colors) {
    if (!color) continue;
    const alpha = color[3] * remaining;
    for (let channel = 0; channel < 3; channel++) result[channel] += color[channel] * alpha;
    remaining *= 1 - color[3];
    if (remaining <= 0.001) break;
  }
  return result;
}

/** What shows through where every layer under the header is see-through. The page is opaque, so this is a fallback. */
const HEADER_BACKDROP = [0, 0, 0, 1];

export function headerContrastTone(backgrounds) {
  const luminance = backgrounds.reduce((sum, color) => sum + color.reduce((light, channel, index) => {
    const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    return light + linear * [0.2126, 0.7152, 0.0722][index];
  }, 0), 0) / Math.max(1, backgrounds.length);
  return (luminance + 0.05) / 0.05 > 1.05 / (luminance + 0.05) ? "dark" : "light";
}

export function observeHeaderContrast(header) {
  const document = header.ownerDocument;
  const window = document.defaultView;
  const changed = new Set();
  let frame = null;
  let active = true;

  function update() {
    frame = null;
    const base = HEADER_BACKDROP;
    const colors = new Map();
    const hits = new Map();
    const updates = [];
    const bounds = header.getBoundingClientRect();
    for (const node of header.querySelectorAll(FOREGROUND_SELECTOR)) {
      if (node.closest(DECORATION_SELECTOR) || node.ownerSVGElement) continue;
      const hasText = [...node.childNodes].some((child) => child.nodeType === 3 && child.textContent.trim());
      if (!hasText && !node.matches("svg, input, textarea, select")) continue;
      const rect = node.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom <= bounds.top || rect.top >= bounds.bottom) continue;
      const y = Math.round(Math.max(bounds.top, Math.min(bounds.bottom - 1, rect.top + rect.height / 2)));
      const backgrounds = SAMPLE_POSITIONS.map((position) => {
        const x = Math.round(Math.max(0, Math.min(window.innerWidth - 1, rect.left + rect.width * position)));
        const key = `${x},${y}`;
        if (!hits.has(key)) hits.set(key, document.elementsFromPoint(x, y));
        const layers = hits.get(key).filter((element) => {
          if (element.closest(".app-header__fade")) return false;
          return !header.contains(element) || element === node || element.contains(node);
        });
        return compositeHeaderBackground([...layers.map((element) => {
          if (!colors.has(element)) colors.set(element, parseHeaderColor(window.getComputedStyle(element).backgroundColor));
          return colors.get(element);
        }), base]);
      });
      updates.push([node, headerContrastTone(backgrounds), new Set(backgrounds.map((background) => headerContrastTone([background]))).size > 1]);
    }
    for (const [node, tone, mixed] of updates) {
      if (node.dataset.headerContrast !== tone) node.dataset.headerContrast = tone;
      if (mixed) node.dataset.headerMixed = "true";
      else delete node.dataset.headerMixed;
      changed.add(node);
    }
    for (const node of changed) if (!header.contains(node)) changed.delete(node);
  }

  function schedule() {
    if (!active || document.hidden || frame !== null) return;
    frame = window.requestAnimationFrame(update);
  }

  const resize = new window.ResizeObserver(schedule);
  resize.observe(header);
  if (header.parentElement) resize.observe(header.parentElement);
  const mutations = new window.MutationObserver(schedule);
  mutations.observe(header, { childList: true, subtree: true, attributes: true, attributeFilter: HEADER_MUTATION_ATTRIBUTES });
  document.addEventListener("scroll", schedule, { capture: true, passive: true });
  document.addEventListener("visibilitychange", schedule);
  window.addEventListener("resize", schedule);
  header.addEventListener("pointerover", schedule);
  header.addEventListener("pointerout", schedule);
  header.addEventListener("focusin", schedule);
  header.addEventListener("focusout", schedule);
  document.fonts?.ready.then(schedule);
  update();

  return () => {
    active = false;
    resize.disconnect();
    mutations.disconnect();
    document.removeEventListener("scroll", schedule, true);
    document.removeEventListener("visibilitychange", schedule);
    window.removeEventListener("resize", schedule);
    header.removeEventListener("pointerover", schedule);
    header.removeEventListener("pointerout", schedule);
    header.removeEventListener("focusin", schedule);
    header.removeEventListener("focusout", schedule);
    if (frame !== null) window.cancelAnimationFrame(frame);
    for (const node of changed) {
      delete node.dataset.headerContrast;
      delete node.dataset.headerMixed;
    }
  };
}
