// A timestamp survives workspace serialization. Keep an indefinite snooze distinct from a cleared one.
export const INDEFINITE = "indefinite";

export function snoozeDeadline(value) {
  return value === INDEFINITE ? Infinity : Number.isFinite(value) ? value : 0;
}

export function snoozePresets(now) {
  const at = (days, hour) => +new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour);
  const evening = at(0, 18);
  return [
    { label: "In 1 hour", until: +now + 3600000 },
    { label: "In 3 hours", until: +now + 10800000 },
    ...(evening > +now ? [{ label: "This evening", until: evening }] : []),
    { label: "Tomorrow", until: at(1, 9) },
    { label: "Next week", until: at(8 - (now.getDay() || 7), 9), weekday: true },
    { label: "Indefinitely", until: INDEFINITE },
  ];
}

export function localDateTime(timestamp) {
  const date = new Date(timestamp);
  return new Date(timestamp - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
