import React from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";
import "./motion.css";
import "./dictation.css";
import { paceAmbientMotion } from "./ambientMotion";
import { ACCENT_COLOR_STORAGE_KEY, applyAccentColor, storedAccentColor } from "./accentColor";

const platform = window.outpost?.platform || navigator.userAgentData?.platform || navigator.platform || "";
if (/mac|darwin/i.test(platform) || /Mac/.test(navigator.userAgent)) {
  document.documentElement.classList.add("is-macos");
}

// Paint the saved accent before the first frame, and follow a change made in another window.
applyAccentColor(storedAccentColor());
window.addEventListener("storage", (event) => {
  if (event.key === ACCENT_COLOR_STORAGE_KEY) applyAccentColor(storedAccentColor());
});

paceAmbientMotion();

// QA pages live in the git-ignored __qa/ folder. The glob finds nothing when it is absent, and
// production builds drop this branch.
const qaPages = import.meta.env.DEV && window.location.pathname.startsWith("/__qa/")
  ? import.meta.glob("../__qa/pages.js")
  : {};
const QaPage = await Object.values(qaPages)[0]?.().then((module) => module.loadQaPage(window.location.pathname));

const surface = new URLSearchParams(window.location.search).get("surface");

async function loadSurface() {
  if (surface === "browser" && window.browser) return (await import("./BrowserWindow.jsx")).BrowserWindow;
  if (surface === "dictation" && window.dictationStrip) return (await import("./DictationStrip.jsx")).DictationStripWindow;
  if (QaPage) return QaPage;
  return (await import("./App.jsx")).App;
}

// The main window encodes proof clips the agent records; the encoder loads on first use.
if (!surface && !QaPage) {
  window.outpost?.onProofEncode?.(async ({ id, job }) => {
    try {
      const { encodeProofClip } = await import("./proofEncoder.js");
      window.outpost.proofEncoded(id, { ok: true, ...(await encodeProofClip(job)) });
    } catch (error) {
      window.outpost.proofEncoded(id, { ok: false, error: error?.message || "The clip could not be encoded." });
    }
  });
}

const Surface = await loadSurface();

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <Surface />
  </React.StrictMode>,
);
