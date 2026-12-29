/**
 * /__qa/images: the Images page (`ImagesPage.jsx`) on sample data, with no
 * files on disk. Each sample is an inline SVG drawn to look like a screenshot
 * or a generated picture.
 */

export const SANDBOX_NOW = new Date("2026-10-22T15:30:00");

function svg(width, height, body) {
  const markup = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
}

function bars(count, { x, y, width, height, color, highlight = -1, highlightColor = "#d8572a", seed = 1 }) {
  const step = width / count;
  return Array.from({ length: count }, (_, index) => {
    const barHeight = height * (0.25 + (((index + seed) * 37) % 70) / 100);
    return `<rect x="${x + index * step + step * 0.18}" y="${y + height - barHeight}" width="${step * 0.64}" height="${barHeight}" rx="6" fill="${index === highlight ? highlightColor : color}"/>`;
  }).join("");
}

const DRAW = {
  dashboard: ({ accent = "#d8572a", seed = 1 }) => svg(1600, 1000, `
    <rect width="1600" height="1000" fill="#f4f3ef"/>
    <rect width="260" height="1000" fill="#e9e7e1"/>
    <rect x="32" y="36" width="120" height="18" rx="9" fill="#1d1d1b"/>
    ${[0, 1, 2, 3, 4, 5].map((row) => `<rect x="32" y="${108 + row * 44}" width="${150 - (row % 3) * 22}" height="14" rx="7" fill="#b9b6ad"/>`).join("")}
    <rect x="316" y="40" width="380" height="30" rx="8" fill="#1d1d1b"/>
    <rect x="316" y="84" width="560" height="14" rx="7" fill="#9c998f"/>
    ${[0, 1, 2].map((col) => `<rect x="${316 + col * 420}" y="140" width="396" height="180" rx="18" fill="#fff"/><rect x="${348 + col * 420}" y="172" width="120" height="14" rx="7" fill="#9c998f"/><rect x="${348 + col * 420}" y="214" width="${180 + col * 30}" height="44" rx="10" fill="#1d1d1b"/>`).join("")}
    <rect x="316" y="352" width="1236" height="600" rx="18" fill="#fff"/>
    ${bars(12, { x: 360, y: 420, width: 1160, height: 480, color: "#cfccc3", highlight: 9, highlightColor: accent, seed })}
  `),
  code: ({ accent = "#7aa2f7" }) => svg(1600, 1000, `
    <rect width="1600" height="1000" fill="#16161a"/>
    <rect width="1600" height="44" fill="#202026"/>
    ${[0, 1, 2].map((dot) => `<circle cx="${28 + dot * 22}" cy="22" r="7" fill="${["#ff5f57", "#febc2e", "#28c840"][dot]}"/>`).join("")}
    <rect x="0" y="44" width="300" height="956" fill="#1b1b20"/>
    ${Array.from({ length: 14 }, (_, row) => `<rect x="${28 + (row % 4) * 14}" y="${80 + row * 34}" width="${120 + (row * 29) % 90}" height="12" rx="6" fill="#3a3a44"/>`).join("")}
    ${Array.from({ length: 24 }, (_, row) => {
      const indent = [0, 1, 2, 2, 1, 2, 3, 3, 2, 1][row % 10] * 36;
      const first = 60 + (row * 47) % 160;
      return `<rect x="${360 + indent}" y="${88 + row * 36}" width="${first}" height="14" rx="7" fill="${row % 5 === 0 ? accent : "#c792ea"}" opacity=".85"/><rect x="${372 + indent + first}" y="${88 + row * 36}" width="${80 + (row * 61) % 300}" height="14" rx="7" fill="#9aa5ce" opacity=".55"/>`;
    }).join("")}
  `),
  landing: ({ accent = "#2563eb", ink = "#0f172a" }) => svg(1600, 1000, `
    <rect width="1600" height="1000" fill="#ffffff"/>
    <rect width="1600" height="72" fill="#f8fafc"/>
    <rect x="64" y="26" width="140" height="20" rx="10" fill="${ink}"/>
    ${[0, 1, 2, 3].map((item) => `<rect x="${980 + item * 120}" y="30" width="84" height="12" rx="6" fill="#94a3b8"/>`).join("")}
    <rect x="1360" y="20" width="176" height="34" rx="17" fill="${accent}"/>
    <rect x="160" y="210" width="760" height="56" rx="12" fill="${ink}"/>
    <rect x="160" y="282" width="620" height="56" rx="12" fill="${ink}"/>
    <rect x="160" y="380" width="560" height="18" rx="9" fill="#64748b"/>
    <rect x="160" y="412" width="480" height="18" rx="9" fill="#64748b"/>
    <rect x="160" y="480" width="220" height="56" rx="28" fill="${accent}"/>
    <rect x="400" y="480" width="200" height="56" rx="28" fill="none" stroke="#cbd5e1" stroke-width="3"/>
    <rect x="1000" y="170" width="460" height="420" rx="28" fill="${accent}" opacity=".14"/>
    <circle cx="1230" cy="380" r="130" fill="${accent}" opacity=".5"/>
    ${[0, 1, 2].map((card) => `<rect x="${160 + card * 440}" y="680" width="400" height="220" rx="20" fill="#f1f5f9"/><rect x="${196 + card * 440}" y="716" width="48" height="48" rx="12" fill="${accent}" opacity=".7"/><rect x="${196 + card * 440}" y="796" width="220" height="16" rx="8" fill="${ink}"/><rect x="${196 + card * 440}" y="828" width="300" height="12" rx="6" fill="#94a3b8"/>`).join("")}
  `),
  chat: ({ accent = "#f0f0f0" }) => svg(1600, 1000, `
    <rect width="1600" height="1000" fill="#0c0c0c"/>
    <rect x="0" y="0" width="64" height="1000" fill="#0c0c0c"/>
    ${[0, 1, 2, 3, 4].map((item) => `<rect x="18" y="${80 + item * 52}" width="28" height="28" rx="8" fill="${item === 0 ? "#2a2a2a" : "#1a1a1a"}"/>`).join("")}
    <rect x="64" y="0" width="320" height="1000" fill="#151515"/>
    ${Array.from({ length: 12 }, (_, row) => `<rect x="92" y="${90 + row * 46}" width="${150 + (row * 41) % 110}" height="12" rx="6" fill="${row === 2 ? "#e5e5e5" : "#4a4a4a"}"/>`).join("")}
    <rect x="1010" y="110" width="440" height="64" rx="20" fill="#262626"/>
    ${[0, 1, 2, 3, 4, 5, 6].map((line) => `<rect x="520" y="${240 + line * 34}" width="${720 - (line * 97) % 300}" height="14" rx="7" fill="#bdbdbd" opacity=".75"/>`).join("")}
    <rect x="520" y="520" width="860" height="200" rx="16" fill="#171717" stroke="#2a2a2a" stroke-width="2"/>
    ${bars(9, { x: 560, y: 550, width: 780, height: 140, color: "#3a3a3a", highlight: 6, highlightColor: accent })}
    <rect x="480" y="870" width="980" height="84" rx="24" fill="#1c1c1c" stroke="#2e2e2e" stroke-width="2"/>
  `),
  phone: ({ accent = "#16a34a" }) => svg(900, 1600, `
    <rect width="900" height="1600" fill="#e7e5e4"/>
    <rect x="150" y="80" width="600" height="1440" rx="80" fill="#111"/>
    <rect x="176" y="106" width="548" height="1388" rx="60" fill="#fafaf9"/>
    <rect x="390" y="128" width="120" height="30" rx="15" fill="#111"/>
    <rect x="216" y="220" width="300" height="34" rx="10" fill="#1c1917"/>
    <rect x="216" y="270" width="220" height="16" rx="8" fill="#a8a29e"/>
    ${[0, 1, 2, 3].map((card) => `<rect x="216" y="${330 + card * 230}" width="468" height="200" rx="26" fill="#fff"/><rect x="246" y="${360 + card * 230}" width="72" height="72" rx="18" fill="${accent}" opacity="${0.35 + card * 0.15}"/><rect x="338" y="${372 + card * 230}" width="${200 + card * 20}" height="18" rx="9" fill="#292524"/><rect x="338" y="${404 + card * 230}" width="160" height="14" rx="7" fill="#a8a29e"/>`).join("")}
    <rect x="216" y="1300" width="468" height="96" rx="48" fill="${accent}"/>
  `),
  report: ({ accent = "#0ea5e9", seed = 3 }) => svg(1600, 1000, `
    <rect width="1600" height="1000" fill="#fbfaf7"/>
    <rect x="80" y="70" width="520" height="36" rx="10" fill="#1f2937"/>
    <rect x="80" y="122" width="360" height="16" rx="8" fill="#9ca3af"/>
    ${[0, 1, 2, 3].map((stat) => `<rect x="${80 + stat * 365}" y="190" width="335" height="150" rx="16" fill="#fff" stroke="#ece8df" stroke-width="2"/><rect x="${108 + stat * 365}" y="218" width="110" height="14" rx="7" fill="#9ca3af"/><rect x="${108 + stat * 365}" y="256" width="${150 + stat * 18}" height="40" rx="10" fill="#1f2937"/>`).join("")}
    <rect x="80" y="380" width="900" height="540" rx="18" fill="#fff" stroke="#ece8df" stroke-width="2"/>
    <polyline fill="none" stroke="${accent}" stroke-width="8" stroke-linejoin="round" points="${Array.from({ length: 12 }, (_, point) => `${130 + point * 74},${820 - (((point + seed) * 53) % 300) - point * 18}`).join(" ")}"/>
    <rect x="1020" y="380" width="500" height="540" rx="18" fill="#fff" stroke="#ece8df" stroke-width="2"/>
    ${[0, 1, 2, 3, 4, 5].map((row) => `<rect x="1056" y="${430 + row * 76}" width="${380 - row * 46}" height="30" rx="8" fill="${accent}" opacity="${1 - row * 0.13}"/>`).join("")}
  `),
  planet: ({ hue = "#3b3f8f", ring = "#f6e7d0" }) => svg(1200, 1200, `
    <defs>
      <radialGradient id="g" cx="50%" cy="38%" r="70%"><stop offset="0" stop-color="${hue}"/><stop offset=".55" stop-color="#14152e"/><stop offset="1" stop-color="#07070d"/></radialGradient>
      <linearGradient id="p" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6c28b"/><stop offset="1" stop-color="#c2410c"/></linearGradient>
    </defs>
    <rect width="1200" height="1200" fill="url(#g)"/>
    ${Array.from({ length: 70 }, (_, star) => `<circle cx="${(star * 233) % 1200}" cy="${(star * 389) % 1200}" r="${1 + (star % 3)}" fill="#fff" opacity="${0.3 + (star % 5) / 8}"/>`).join("")}
    <circle cx="600" cy="600" r="230" fill="url(#p)"/>
    <g transform="rotate(-14 600 600)"><ellipse cx="600" cy="600" rx="420" ry="96" fill="none" stroke="${ring}" stroke-opacity=".6" stroke-width="12"/></g>
  `),
  landscape: ({ sky = "#fb923c", ground = "#1e1b4b" }) => svg(1600, 1000, `
    <defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1e1b4b"/><stop offset=".62" stop-color="${sky}"/><stop offset="1" stop-color="#fde68a"/></linearGradient></defs>
    <rect width="1600" height="1000" fill="url(#s)"/>
    <circle cx="1080" cy="560" r="120" fill="#fff7ed" opacity=".9"/>
    <path d="M0 700 L260 480 L420 620 L640 380 L880 640 L1060 520 L1300 700 L1600 560 L1600 1000 L0 1000 Z" fill="${ground}" opacity=".75"/>
    <path d="M0 820 L300 660 L560 800 L820 640 L1120 820 L1400 700 L1600 780 L1600 1000 L0 1000 Z" fill="${ground}"/>
  `),
  product: ({ body = "#d4d4d8", backdrop = "#7c3aed" }) => svg(1200, 1200, `
    <defs><radialGradient id="b" cx="50%" cy="40%" r="75%"><stop offset="0" stop-color="${backdrop}"/><stop offset="1" stop-color="#09090b"/></radialGradient></defs>
    <rect width="1200" height="1200" fill="url(#b)"/>
    <ellipse cx="600" cy="880" rx="360" ry="40" fill="#000" opacity=".45"/>
    <path d="M300 520 L600 380 L900 520 L900 760 L600 900 L300 760 Z" fill="${body}"/>
    <path d="M300 520 L600 660 L900 520 L600 380 Z" fill="#fafafa"/>
    <path d="M600 660 L900 520 L900 760 L600 900 Z" fill="#a1a1aa"/>
    ${[0, 1, 2].map((port) => `<rect x="${380 + port * 60}" y="${700 + port * 26}" width="36" height="18" rx="4" fill="#27272a" transform="skewY(25)"/>`).join("")}
    <circle cx="780" cy="720" r="10" fill="#22d3ee"/>
  `),
  mark: ({ fill = "#f97316", backdrop = "#fff7ed" }) => svg(1200, 1200, `
    <rect width="1200" height="1200" fill="${backdrop}"/>
    <circle cx="600" cy="600" r="300" fill="none" stroke="${fill}" stroke-width="64"/>
    <circle cx="600" cy="600" r="120" fill="${fill}"/>
    <circle cx="860" cy="420" r="56" fill="#1c1917"/>
  `),
  kart: ({ paint = "#ef4444", track = "#334155" }) => svg(1600, 1000, `
    <rect width="1600" height="1000" fill="#7dd3fc"/>
    <rect y="620" width="1600" height="380" fill="${track}"/>
    ${Array.from({ length: 8 }, (_, dash) => `<rect x="${dash * 220}" y="800" width="120" height="16" rx="8" fill="#f8fafc" opacity=".8"/>`).join("")}
    <path d="M520 640 L620 520 L980 520 L1100 640 Z" fill="${paint}"/>
    <rect x="460" y="620" width="700" height="90" rx="40" fill="${paint}"/>
    <circle cx="760" cy="500" r="56" fill="#fde047"/>
    ${[580, 1040].map((x) => `<circle cx="${x}" cy="720" r="70" fill="#0f172a"/><circle cx="${x}" cy="720" r="28" fill="#94a3b8"/>`).join("")}
  `),
  flyer: ({ fill = "#065f46", paper = "#fef3c7" }) => svg(1000, 1400, `
    <rect width="1000" height="1400" fill="${paper}"/>
    <rect x="80" y="80" width="840" height="560" rx="24" fill="${fill}"/>
    <path d="M500 180 L500 540 M380 300 L620 300" stroke="${paper}" stroke-width="40" stroke-linecap="round"/>
    <rect x="80" y="700" width="700" height="64" rx="12" fill="#1c1917"/>
    <rect x="80" y="784" width="520" height="64" rx="12" fill="#1c1917"/>
    <rect x="80" y="900" width="600" height="22" rx="11" fill="#78716c"/>
    <rect x="80" y="940" width="480" height="22" rx="11" fill="#78716c"/>
    <rect x="80" y="1180" width="360" height="90" rx="45" fill="${fill}"/>
  `),
};

const DAY = 24 * 60 * 60 * 1000;
const MB = 1024 * 1024;

function daysAgo(days, hour = 10, minute = 0) {
  const date = new Date(SANDBOX_NOW.getTime() - days * DAY);
  date.setHours(hour, minute, 0, 0);
  return date.toISOString();
}

const CHATS = {
  crash: { id: "c-crash", name: "Outpost crashing on launch" },
  acme: { id: "c-acme", name: "Acme Google Ads report" },
  hardware: { id: "c-hardware", name: "HardwareLab product images" },
  clinic: { id: "c-clinic", name: "ClinicBoard landing page" },
  racer: { id: "c-racer", name: "ArcadeRacer kart concepts" },
  community: { id: "c-community", name: "Community hall fall flyer" },
  outpostSite: { id: "c-outpost-site", name: "Outpost homepage hero" },
  gsc: { id: "c-gsc", name: "GSC report for Acme" },
  northwind: { id: "c-northwind", name: "Northwind logo ideas" },
};

/**
 * `usedIn` lists the chats whose messages show the image. An empty list means
 * the chat was deleted and only the file is left.
 */
const SEEDS = [
  { name: "crash-report.png", source: "attached", draw: "code", options: { accent: "#f7768e" }, days: 0, hour: 14, minute: 12, bytes: 3.1 * MB, width: 2880, height: 1800, usedIn: [CHATS.crash] },
  { name: "Screenshot 2026-10-22 at 9.41.07 AM.png", source: "attached", draw: "chat", days: 0, hour: 9, minute: 41, bytes: 5.8 * MB, width: 3024, height: 1890, usedIn: [CHATS.crash, CHATS.outpostSite] },
  { name: "outpost-hero-moon.png", source: "generated", draw: "planet", options: { hue: "#4338ca" }, days: 0, hour: 8, minute: 5, bytes: 2.2 * MB, width: 1536, height: 1536, prompt: "A small moon in a thin ring over a near-black sky, soft rim light, minimal, room for a headline on the left", usedIn: [CHATS.outpostSite] },
  { name: "ads-dashboard.png", source: "attached", draw: "dashboard", options: { accent: "#16a34a", seed: 4 }, days: 1, hour: 16, minute: 2, bytes: 4.4 * MB, width: 2880, height: 1800, usedIn: [CHATS.acme] },
  { name: "campaigns-30d.png", source: "attached", draw: "report", options: { accent: "#16a34a", seed: 2 }, days: 1, hour: 15, minute: 48, bytes: 2.7 * MB, width: 2560, height: 1600, usedIn: [CHATS.acme] },
  { name: "conversion-split.png", source: "attached", draw: "dashboard", options: { accent: "#0ea5e9", seed: 7 }, days: 1, hour: 15, minute: 30, bytes: 3.9 * MB, width: 2880, height: 1800, usedIn: [CHATS.acme, CHATS.gsc] },
  { name: "ms-a2-render.png", source: "generated", draw: "product", options: { backdrop: "#7c3aed" }, days: 2, hour: 11, minute: 20, bytes: 2.4 * MB, width: 1536, height: 1536, prompt: "Studio render of a compact silver mini PC on a violet gradient, three-quarter view, soft floor shadow", usedIn: [CHATS.hardware] },
  { name: "ms-a2-render-2.png", source: "generated", draw: "product", options: { backdrop: "#0f766e", body: "#e4e4e7" }, days: 2, hour: 11, minute: 24, bytes: 2.3 * MB, width: 1536, height: 1536, prompt: "Same mini PC, teal backdrop, slightly lower camera", usedIn: [CHATS.hardware] },
  { name: "ms-a2-render-3.png", source: "generated", draw: "product", options: { backdrop: "#b45309", body: "#d6d3d1" }, days: 2, hour: 11, minute: 27, bytes: 2.3 * MB, width: 1536, height: 1536, prompt: "Same mini PC, warm amber backdrop for the deals page", usedIn: [CHATS.hardware] },
  { name: "cb-landing-before.png", source: "attached", draw: "landing", options: { accent: "#2563eb" }, days: 4, hour: 13, minute: 3, bytes: 4.9 * MB, width: 2880, height: 1800, usedIn: [CHATS.clinic] },
  { name: "cb-landing-mobile.png", source: "attached", draw: "phone", options: { accent: "#2563eb" }, days: 4, hour: 13, minute: 10, bytes: 1.6 * MB, width: 1179, height: 2556, usedIn: [CHATS.clinic] },
  { name: "cb-hero-option-b.png", source: "generated", draw: "landscape", options: { sky: "#38bdf8", ground: "#0c4a6e" }, days: 4, hour: 13, minute: 40, bytes: 2.6 * MB, width: 1536, height: 1024, prompt: "Calm countryside at first light, clinic in the distance, wide crop for a hiring page hero", usedIn: [CHATS.clinic] },
  { name: "kart-red-concept.png", source: "generated", draw: "kart", options: { paint: "#ef4444" }, days: 6, hour: 20, minute: 15, bytes: 2.1 * MB, width: 1536, height: 1024, prompt: "Chunky N64-era go-kart, red paint, yellow helmet, sunny track, low-poly look", usedIn: [CHATS.racer] },
  { name: "kart-green-concept.png", source: "generated", draw: "kart", options: { paint: "#22c55e", track: "#3f3f46" }, days: 6, hour: 20, minute: 19, bytes: 2.1 * MB, width: 1536, height: 1024, prompt: "Same kart in green for the second racer", usedIn: [] },
  { name: "kart-blue-concept.png", source: "generated", draw: "kart", options: { paint: "#3b82f6", track: "#1e293b" }, days: 6, hour: 20, minute: 23, bytes: 2.0 * MB, width: 1536, height: 1024, prompt: "Same kart in blue, dusk lighting", usedIn: [] },
  { name: "fall-flyer-draft.png", source: "generated", draw: "flyer", options: { fill: "#9a3412", paper: "#ffedd5" }, days: 9, hour: 10, minute: 0, bytes: 1.9 * MB, width: 1024, height: 1536, prompt: "Warm fall event flyer, simple geometric mark, large date block, plenty of whitespace", usedIn: [CHATS.community] },
  { name: "bulletin-photo.jpg", source: "attached", draw: "flyer", options: { fill: "#065f46", paper: "#f5f5f4" }, days: 9, hour: 9, minute: 32, bytes: 3.4 * MB, width: 3024, height: 4032, usedIn: [CHATS.community] },
  { name: "northwind-mark-1.png", source: "generated", draw: "mark", options: { fill: "#f97316" }, days: 15, hour: 17, minute: 2, bytes: 0.9 * MB, width: 1024, height: 1024, prompt: "Geometric light mark, ring and core, one orbiting dot, flat orange", usedIn: [CHATS.northwind] },
  { name: "northwind-mark-2.png", source: "generated", draw: "mark", options: { fill: "#0f766e", backdrop: "#f0fdfa" }, days: 15, hour: 17, minute: 6, bytes: 0.9 * MB, width: 1024, height: 1024, prompt: "Same mark in deep teal", usedIn: [] },
  { name: "gsc-queries.png", source: "attached", draw: "report", options: { accent: "#6366f1", seed: 5 }, days: 22, hour: 14, minute: 45, bytes: 2.8 * MB, width: 2560, height: 1600, usedIn: [CHATS.gsc] },
  { name: "Screenshot 2026-09-28 at 4.02.55 PM.png", source: "attached", draw: "dashboard", options: { accent: "#e11d48", seed: 9 }, days: 24, hour: 16, minute: 2, bytes: 6.2 * MB, width: 3024, height: 1890, usedIn: [] },
  { name: "Screenshot 2026-09-28 at 4.05.10 PM.png", source: "attached", draw: "code", options: { accent: "#e0af68" }, days: 24, hour: 16, minute: 5, bytes: 5.1 * MB, width: 3024, height: 1890, usedIn: [] },
  { name: "old-pricing-page.png", source: "attached", draw: "landing", options: { accent: "#9333ea", ink: "#1e1b4b" }, days: 31, hour: 11, minute: 15, bytes: 4.6 * MB, width: 2880, height: 1800, usedIn: [CHATS.outpostSite] },
  { name: "space-banner.png", source: "generated", draw: "planet", options: { hue: "#be185d", ring: "#fbcfe8" }, days: 33, hour: 18, minute: 30, bytes: 2.5 * MB, width: 1536, height: 1536, prompt: "Magenta nebula with a ringed planet, poster style", usedIn: [CHATS.outpostSite] },
];

export const SANDBOX_IMAGES = SEEDS.map((seed, index) => ({
  id: `img-${index + 1}`,
  name: seed.name,
  source: seed.source,
  src: DRAW[seed.draw](seed.options || {}),
  createdAt: daysAgo(seed.days, seed.hour, seed.minute),
  bytes: Math.round(seed.bytes),
  width: seed.width,
  height: seed.height,
  prompt: seed.prompt || "",
  usedIn: seed.usedIn,
}));
