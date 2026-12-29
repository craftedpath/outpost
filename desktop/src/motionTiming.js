export function cssTimeMs(value) {
  const time = String(value || "").trim();
  const number = Number.parseFloat(time);
  if (!Number.isFinite(number) || number < 0) return 0;
  return time.endsWith("ms") ? number : time.endsWith("s") ? number * 1000 : 0;
}

export function scheduleMotionExit(onExit, token, environment = window) {
  const media = environment.matchMedia("(prefers-reduced-motion: reduce)");
  const duration = cssTimeMs(environment.getComputedStyle(environment.document.documentElement).getPropertyValue(token));
  let timer;
  let finished = false;
  function finish() {
    if (finished) return;
    finished = true;
    environment.clearTimeout(timer);
    media.removeEventListener("change", onPreferenceChange);
    onExit();
  }
  function onPreferenceChange(event) {
    if (event.matches) finish();
  }
  if (media.matches || duration === 0) {
    finish();
  } else {
    media.addEventListener("change", onPreferenceChange);
    timer = environment.setTimeout(finish, duration);
  }
  return () => {
    finished = true;
    environment.clearTimeout(timer);
    media.removeEventListener("change", onPreferenceChange);
  };
}
