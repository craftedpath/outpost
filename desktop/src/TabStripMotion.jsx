import { Component, createRef } from "react";

// Match Envoy's enter, exit and neighbor slides. Take the first measurement
// just before React changes the DOM, including any slide still in progress.
function positions(root) {
  const result = new Map();
  for (const node of root.querySelectorAll("[data-strip-key]")) {
    if (node.closest("[inert]")) continue;
    result.set(node.dataset.stripKey, { node, rect: node.getBoundingClientRect() });
  }
  return result;
}

export class TabStripMotion extends Component {
  root = createRef();
  running = new Set();

  getSnapshotBeforeUpdate(previous) {
    const root = this.root.current;
    if (!root || previous.order === this.props.order || root.querySelector(".is-reordering")
      || matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
    return positions(root);
  }

  stop = () => {
    for (const animation of this.running) animation.cancel();
    this.running.clear();
    this.root.current?.querySelectorAll("[data-tab-exit]").forEach(node => node.remove());
  };

  componentWillUnmount() {
    this.stop();
  }

  componentDidUpdate(previous, state, before) {
    if (!before || this.root.current.querySelector(".is-reordering")) return;
    this.stop();
    const root = this.root.current;
    const after = positions(root);
    const bounds = root.getBoundingClientRect();
    const timing = { duration: 200, easing: getComputedStyle(root).getPropertyValue("--tabs-ease").trim() || "cubic-bezier(0.22, 1, 0.36, 1)" };
    const play = (node, frames, cleanup) => {
      const animation = node.animate(frames, timing);
      this.running.add(animation);
      animation.onfinish = animation.oncancel = () => {
        this.running.delete(animation);
        cleanup?.();
      };
    };
    const small = { opacity: 0, transform: "scale(0.9)" };
    const full = { opacity: 1, transform: "none" };
    for (const [key, { node, rect }] of after) {
      const old = before.get(key);
      if (!old) {
        if (after.size > before.size) play(node, [small, full]);
        continue;
      }
      const dx = old.rect.left - rect.left;
      if (Math.abs(dx) >= 0.5) play(node, [{ transform: `translateX(${dx}px)` }, { transform: "none" }]);
    }
    if (before.size <= after.size) return;
    // Only the tab chrome fades. Release its page and handlers immediately.
    for (const [key, { node, rect }] of before) {
      if (after.has(key) || rect.right <= bounds.left || rect.left >= bounds.right) continue;
      const exit = node.cloneNode(true);
      exit.inert = true;
      exit.setAttribute("aria-hidden", "true");
      exit.dataset.tabExit = "";
      exit.querySelectorAll("[id]").forEach(child => child.removeAttribute("id"));
      Object.assign(exit.style, {
        position: "absolute", pointerEvents: "none", overflow: "hidden",
        left: `${rect.left - bounds.left}px`, top: `${rect.top - bounds.top}px`,
        width: `${rect.width}px`, height: `${rect.height}px`, minWidth: "0",
      });
      root.append(exit);
      play(exit, [full, small], () => exit.remove());
    }
  }

  render() {
    return this.props.children(this.root, this.stop);
  }
}
