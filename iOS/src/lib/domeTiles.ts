/**
 * The logo's geometry: a ball standing on the ground, covered in square tiles,
 * with an arched door in the front. Light starts at the door and spreads over
 * the ball, so every tile has a delay set by how far it is from the door.
 * Tiles that light together share a wave, and only waves animate.
 * `desktop/src/domeTiles.js` is the same code; desktop/tests/motion.test.mjs compares them.
 */
export const PULSE_MS = 3000;
export const DOME_VIEW_BOX = "2 -4 96 96";
const CENTER = 50;
const RADIUS = 46;
const FLOOR = -0.74;
const SPREAD_MS = 1750;
const WAVE_MS = 75;
const LAYOUTS = {
  full: { rows: 12, door: 0.32, gap: 0.31 },
  // Under about 32px there is only room for a door two tiles wide.
  small: { rows: 6, door: 0.4, gap: 0.36 },
};

export type DomeWave = { key: string; door: boolean; delay: number; tiles: { d: string; shade: number }[] };

const round = (value: number) => Math.round(value * 100) / 100;

function isDoor(x: number, y: number, half: number) {
  const arch = -0.02;
  return y < arch ? Math.abs(x) < half : Math.hypot(x, y - arch) < half;
}

/** The far edge of the ball hides anything past a quarter turn. */
const facing = (turn: number) => Math.min(Math.PI / 2, Math.max(-Math.PI / 2, turn));

function buildTiles({ rows, door, gap }: { rows: number; door: number; gap: number }): DomeWave[] {
  const step = (Math.PI / 2 - Math.asin(FLOOR)) / rows;
  const waves = new Map<string, DomeWave>();
  for (let row = 0; row < rows; row += 1) {
    const lat = Math.PI / 2 - (row + 0.5) * step;
    const ring = Math.cos(lat);
    const y = Math.sin(lat);
    // An even count keeps the columns, and so the door, centered.
    const count = Math.max(4, Math.round((Math.PI * ring) / step) * 2);
    const wide = (Math.PI * 2) / count;
    for (let index = 0; index < count; index += 1) {
      const turn = (index + 0.5) * wide - Math.PI;
      const x = Math.sin(turn) * ring;
      const z = Math.cos(turn) * ring;
      if (z <= 0) continue;
      const half = (wide * (1 - gap)) / 2;
      const rise = (step * (1 - gap)) / 2;
      const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([side, up]) => {
        const at = lat + up * rise;
        return `${round(CENTER + Math.sin(facing(turn + side * half)) * Math.cos(at) * RADIUS)} ${round(CENTER - Math.sin(at) * RADIUS)}`;
      });
      const isLit = isDoor(x, y, door);
      const away = Math.acos(Math.min(1, Math.max(-1, z * Math.sqrt(0.75) - y * 0.5)));
      const jitter = ((row * 13 + index * 7) % 5) * 26;
      const wave = Math.round(((away / Math.PI) * SPREAD_MS + jitter) / WAVE_MS);
      const key = `${isLit ? "door" : "dome"}-${wave}`;
      if (!waves.has(key)) waves.set(key, { key, door: isLit, delay: wave * WAVE_MS, tiles: [] });
      waves.get(key)!.tiles.push({ d: `M${corners.join("L")}Z`, shade: round(isLit ? 0.35 + 0.65 * Math.sqrt(z) : 0.42 + 0.58 * z) });
    }
  }
  return [...waves.values()];
}

/** Waves of tiles for each size of the logo: `{ key, door, delay, tiles: [{ d, shade }] }`. */
export const DOME_WAVES = { full: buildTiles(LAYOUTS.full), small: buildTiles(LAYOUTS.small) };
