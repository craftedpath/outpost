import { createRoot } from "react-dom/client";
import "../src/styles.css";
import "../src/motion.css";
import "./sidepanel.css";

// ?demo renders sample chats without Chrome or Outpost, for screenshots and design review.
const demo = new URLSearchParams(window.location.search).has("demo") ? await import("./demo.js") : null;
demo?.installDemoChrome();
const { SidePanelApp } = await import("./SidePanelApp.jsx");

// Tell the extension this window's panel is open, so Cmd+Shift+O closes it.
if (!demo && globalThis.chrome?.windows) {
  chrome.windows.getCurrent().then(({ id }) => {
    const port = chrome.runtime.connect({ name: `sidepanel:${id}` });
    port.onMessage.addListener((message) => {
      if (message?.type === "close") window.close();
    });
  }).catch(() => {});
}

createRoot(document.getElementById("root")).render(demo ? <SidePanelApp connectionFactory={demo.createDemoConnection} /> : <SidePanelApp />);
