import { Component, createRef } from "react";
import { cssTimeMs } from "./motionTiming";

// The shelf grows up from the bottom until it reaches its height limit.
// Measure the actual displacement so runs already in place stay still.
function positions(shelf) {
  const list = shelf.previousElementSibling;
  const nodes = shelf.querySelectorAll(
    ":scope > :first-child > .bot-section__title, :scope > :first-child .codebase-thread, :scope > .bot-section:not(:first-child)",
  );
  const upper = list?.matches(".bot-list--code")
    ? list.querySelectorAll(":scope > .codebase-threads > .codebase-thread, :scope > .bot-section")
    : [];
  return new Map([...nodes, ...upper].map(node => [node, node.getBoundingClientRect()]));
}

export class ThreadShelfMotion extends Component {
  shelf = createRef();
  animations = new Set();

  getSnapshotBeforeUpdate(previous) {
    if (!previous.open || !this.props.open || previous.placeId !== this.props.placeId
      || this.props.count <= previous.count || matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
    return positions(this.shelf.current);
  }

  stop = () => {
    for (const animation of this.animations) animation.cancel();
    this.animations.clear();
    this.exit?.remove();
    this.exit = null;
  };

  componentWillUnmount() {
    this.stop();
  }

  componentDidUpdate(previous, state, before) {
    const { count, open, placeId } = this.props;
    if (previous.count === count && previous.open === open && previous.placeId === placeId) return;
    this.stop();
    if (!before) return;
    const shelf = this.shelf.current;
    const after = positions(shelf);
    const style = getComputedStyle(shelf);
    const time = token => cssTimeMs(style.getPropertyValue(token));
    const duration = time("--duration-fast");
    const handoff = time("--duration-micro");
    const easing = style.getPropertyValue("--ease-smooth-out").trim();
    const play = (node, frames, options) => {
      const animation = node.animate(frames, { duration, easing, fill: "backwards", ...options });
      this.animations.add(animation);
      animation.onfinish = animation.oncancel = () => {
        this.animations.delete(animation);
        if (this.exit === node) {
          node.remove();
          this.exit = null;
        }
      };
    };
    // Retain only the departing row's appearance, never its actions or focus.
    const list = shelf.previousElementSibling;
    for (const [node, rect] of before) {
      if (after.has(node) || !node.matches(".codebase-thread.is-selected:not(.is-working)")) continue;
      const bounds = list.getBoundingClientRect();
      if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) continue;
      const exit = this.exit = node.cloneNode(true);
      exit.inert = true;
      exit.setAttribute("aria-hidden", "true");
      exit.removeAttribute("data-entering");
      exit.querySelector(".codebase-thread__actions")?.remove();
      Object.assign(exit.style, {
        position: "absolute", top: `${rect.top - bounds.top + list.scrollTop}px`,
        left: `${rect.left - bounds.left}px`, width: `${rect.width}px`, pointerEvents: "none",
      });
      list.append(exit);
      play(exit, [{ opacity: 1 }, { opacity: 0, translate: "0 var(--distance-micro)" }], { duration: handoff });
      break;
    }
    for (const [node, rect] of after) {
      const old = before.get(node);
      if (old) {
        const dy = old.top - rect.top;
        if (Math.abs(dy) >= 0.5) {
          const delay = this.exit && list.contains(node) ? time("--duration-stagger") : 0;
          play(node, [{ translate: `0 ${dy}px` }, { translate: "none" }], { delay });
        }
      } else if (shelf.contains(node) && node.matches(".codebase-thread")) {
        // Give the heading and previous first row time to clear the new slot.
        play(node, [{ opacity: 0, translate: "0 calc(-1 * var(--distance-medium))" },
          { opacity: 1, translate: "none" }], { delay: handoff });
      }
    }
  }

  render() {
    return <div className="thread-shelf" ref={this.shelf}>{this.props.children}</div>;
  }
}
