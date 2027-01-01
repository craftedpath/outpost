/** The dictation wave: square cells that light from the middle outward, the way the logo pulses from its door. */

const HISTORY = 420;
const REST = 0.03;
const SAMPLE_MS = 16;
const PITCH = 4.5;
const CELL = 3;

export function createWaveSignal() {
  return { target: REST, level: REST, history: new Array(HISTORY).fill(REST), at: 0, finishing: false };
}

export function resetWaveSignal(signal) {
  Object.assign(signal, createWaveSignal());
}

/** Speech runs from about -54 dB, a quiet room, to -20 dB, close to the microphone. */
export function waveLevel(db) {
  return Math.min(1, Math.max(REST, (db + 54) / 34));
}

/** Rises fast and falls slowly. History moves by the clock, so a slow frame does not slow the ripple. */
export function advanceWave(signal, time) {
  const steps = signal.at ? Math.min(12, Math.floor((time - signal.at) / SAMPLE_MS)) : 1;
  if (!steps) return;
  signal.at = signal.at && steps < 12 ? signal.at + steps * SAMPLE_MS : time;
  const target = signal.finishing ? REST : signal.target;
  for (let step = 0; step < steps; step += 1) {
    signal.level += (target - signal.level) * (target > signal.level ? 0.42 : 0.16);
    signal.history.push(signal.level);
  }
  signal.history.splice(0, steps);
}

export function drawWave(ctx, width, height, signal, time) {
  const cols = Math.floor(width / PITCH) | 1;
  const fit = Math.floor(height / PITCH);
  const rows = fit % 2 ? fit : fit - 1;
  const left = (width - cols * PITCH + PITCH - CELL) / 2;
  const top = (height - rows * PITCH + PITCH - CELL) / 2;
  const mid = (cols - 1) / 2;
  const core = (rows - 1) / 2;
  const { history } = signal;
  for (let col = 0; col < cols; col += 1) {
    const away = Math.abs(col - mid);
    const edge = 1 - (away / (mid + 1)) ** 2;
    const level = history[Math.max(0, history.length - 1 - Math.round(away * 1.5))];
    const grain = 0.62 + 0.38 * Math.sin(col * 2.7 + Math.floor(time / 90) * 1.9) ** 2;
    const reach = Math.max(0, level - 0.05) * grain * (0.45 + 0.55 * edge) * (core + 2.4);
    for (let row = 0; row < rows; row += 1) {
      const off = Math.abs(row - core);
      const lit = Math.min(1, Math.max(0, reach - off + 0.4));
      let alpha = Math.max(off ? 0.055 * edge : 0.3 * edge + 0.05, lit * (1 - off * 0.13) * (0.35 + 0.65 * edge));
      if (signal.finishing && off <= 1) {
        const sweep = Math.abs(((time / 700) % 1) * (cols + 24) - 12 - col);
        alpha = Math.max(alpha, (off ? 0.35 : 1) * Math.max(0, 1 - sweep / 10));
      }
      ctx.globalAlpha = alpha;
      ctx.fillRect(left + col * PITCH, top + row * PITCH, CELL, CELL);
    }
  }
}
