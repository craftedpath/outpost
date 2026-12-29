/** The small print under the two stay-awake toggles. */
export function powerHints(power) {
  const keepAwake = power.keepAwake && power.onBattery
    ? "Paused on battery. Plug in so your phone can reach this Mac."
    : "While it's plugged in, this Mac won't sleep on its own, even with the screen locked.";
  const lidClosed = {
    battery: "Paused on battery. Closing the lid puts this Mac to sleep until you plug it in.",
    hot: "Paused while this Mac cools down. Closing the lid puts it to sleep.",
    "needs-permission": "Turn this off and on again to give Outpost permission.",
    "": "On. Closing the lid won't put this Mac to sleep while it's plugged in. Keep it on a desk, not in a bag.",
  }[power.lidClosed ? power.lidBlocker : "off"] || "For a plugged-in Mac with the lid shut and no display. Asks for your password once, and turns off on battery or if the Mac runs hot.";
  return { keepAwake, lidClosed };
}
