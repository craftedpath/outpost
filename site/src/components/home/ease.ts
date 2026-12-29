export const mix = (from: number, to: number, t: number) => from + (to - from) * t;

/** 0 before `from`, 1 after `to`, and smooth in between. */
export const ease = (from: number, to: number, value: number) => {
    const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
    return t * t * (3 - 2 * t);
};
