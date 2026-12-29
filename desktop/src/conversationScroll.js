import { cssTimeMs } from "./motionTiming.js";

const NEAR_BOTTOM_PX = 80;

export function conversationScrollKey(conversation) {
  return conversation?.id ? JSON.stringify([conversation.id, conversation.messages?.[0]?.id ?? null]) : null;
}

export function conversationIsNearBottom(node, threshold = NEAR_BOTTOM_PX) {
  if (!node) return true;
  return node.scrollHeight - node.scrollTop - node.clientHeight <= threshold;
}

export function pinConversationToBottom(node) {
  if (!node) return;
  node.scrollTop = node.scrollHeight;
}

export function shouldPinConversationOnUpdate({ switchedThread, node } = {}) {
  return Boolean(switchedThread || conversationIsNearBottom(node));
}

export function wheelScrollsNestedSideways(target, boundary, deltaX) {
  if (!deltaX || typeof getComputedStyle !== "function") return false;
  for (let element = target instanceof Element ? target : target?.parentElement; element && element !== boundary; element = element.parentElement) {
    const overflowX = getComputedStyle(element).overflowX;
    if (overflowX !== "auto" && overflowX !== "scroll") continue;
    const room = deltaX > 0 ? element.scrollWidth - element.clientWidth - element.scrollLeft : element.scrollLeft;
    if (room >= 1) return true;
  }
  return false;
}

export function conversationEdgePadding(node) {
  if (!node || typeof getComputedStyle !== "function") return { top: 0, bottom: 0 };
  const styles = getComputedStyle(node);
  return {
    top: Number.parseFloat(styles.paddingTop) || 0,
    bottom: Number.parseFloat(styles.paddingBottom) || 0,
  };
}

export function conversationTopInset(node) {
  if (!node || typeof getComputedStyle !== "function") return 0;
  return Number.parseFloat(getComputedStyle(node).scrollPaddingTop) || 0;
}

export function replyReservePx(viewportHeight, turnHeight, topInset = 0, dockSpace = 0) {
  return Math.max(0, Number(viewportHeight || 0) - Number(topInset || 0) - Number(dockSpace || 0) - Number(turnHeight || 0));
}

export function measureTurnHeight(scroller, turnNode, spacerNode) {
  if (!scroller || !turnNode) return 0;
  const start = turnNode.getBoundingClientRect().top;
  const end = spacerNode ? spacerNode.getBoundingClientRect().top : scroller.getBoundingClientRect().bottom;
  return Math.max(0, end - start);
}

export function conversationReplySpacePx(scroller, turnNode, spacerNode) {
  if (!scroller || !turnNode) return 0;
  return replyReservePx(
    scroller.clientHeight,
    measureTurnHeight(scroller, turnNode, spacerNode),
    conversationTopInset(scroller),
    conversationEdgePadding(scroller).bottom,
  );
}

export function applyConversationReplySpace(scroller, turnNode, spacerNode) {
  if (!spacerNode) return 0;
  const nextHeight = conversationReplySpacePx(scroller, turnNode, spacerNode);
  const nextValue = `${nextHeight}px`;
  if (spacerNode.style.height !== nextValue) spacerNode.style.height = nextValue;
  return nextHeight;
}

export function prefersReducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function scrollTurnToTop(scroller, turnNode, { smooth = false, topInset = conversationTopInset(scroller), onComplete = () => {} } = {}) {
  if (!scroller || !turnNode) return () => {};
  const start = scroller.scrollTop;
  const top = Math.max(0, start + turnNode.getBoundingClientRect().top - scroller.getBoundingClientRect().top - topInset);
  if (!smooth || prefersReducedMotion() || typeof requestAnimationFrame !== "function") {
    scroller.scrollTop = top;
    onComplete();
    return () => {};
  }
  const styles = getComputedStyle(scroller);
  const duration = cssTimeMs(styles.getPropertyValue("--duration-fast")) || 250;
  const points = styles.getPropertyValue("--ease-smooth-out").match(/[\d.]+/g)?.map(Number) || [0.22, 1, 0.36, 1];
  const curve = (t, a, b) => 3 * (1 - t) ** 2 * t * a + 3 * (1 - t) * t ** 2 * b + t ** 3;
  let startedAt = null;
  let frame;
  function tick(now) {
    // React may still be committing a large transcript before the first paint.
    // Start the clock on that paint, not while the send is changing the DOM.
    startedAt ??= now;
    const progress = Math.min(1, (now - startedAt) / duration);
    let low = 0, high = 1;
    for (let i = 0; i < 12; i++) {
      const middle = (low + high) / 2;
      if (curve(middle, points[0], points[2]) < progress) low = middle;
      else high = middle;
    }
    scroller.scrollTop = start + (top - start) * (progress === 1 ? 1 : curve((low + high) / 2, points[1], points[3]));
    if (progress < 1) frame = requestAnimationFrame(tick);
    else onComplete();
  }
  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
}

export function turnHasLeftTheTop(scroller, turnNode, threshold = NEAR_BOTTOM_PX, topInset = conversationTopInset(scroller)) {
  if (!scroller || !turnNode) return false;
  const delta = turnNode.getBoundingClientRect().top - scroller.getBoundingClientRect().top - topInset;
  return delta > threshold;
}
