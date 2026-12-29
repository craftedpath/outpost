export const MATRIX_CYCLE_MS = 1200;
export const MATRIX_DOT_COUNT = 16;
export const MATRIX_TWINKLE_ORDER = [7, 2, 11, 5, 14, 9, 0, 12, 3, 15, 6, 10, 13, 1, 8, 4];
export const MATRIX_ORBIT_RING = [1, 2, 7, 11, 14, 13, 8, 4];
export const MATRIX_PULSE_INNER = [5, 6, 9, 10];
export const MATRIX_ROUNDED_GAPS = [0, 3, 12, 15];

/**
 * Delay in ms for each of the 16 matrix dots. `null` means the dot holds
 * steady (orbit centres). Rounded variants punch holes at the corners.
 */
export function matrixDotDelay(index, variant = "scan", cycle = MATRIX_CYCLE_MS) {
  if (variant === "scan") return (index % 4) * (cycle / 10);
  if (variant === "twinkle") return MATRIX_TWINKLE_ORDER[index] * (cycle / 16);
  if (variant === "orbit") {
    const ring = MATRIX_ORBIT_RING.indexOf(index);
    return ring === -1 ? null : ring * (cycle / 8);
  }
  if (variant === "pulse") return MATRIX_PULSE_INNER.includes(index) ? 0 : cycle * 0.16;
  return 0;
}

export function matrixDotIsGap(index, rounded = false) {
  return Boolean(rounded) && MATRIX_ROUNDED_GAPS.includes(index);
}
