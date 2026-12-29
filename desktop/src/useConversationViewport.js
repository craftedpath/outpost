import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { readChatReadingState, rememberChatReadingState } from "./chatReadingState.js";
import { conversationIsNearBottom, conversationTopInset, pinConversationToBottom, scrollTurnToTop, wheelScrollsNestedSideways } from "./conversationScroll.js";

export function useConversationViewport(scrollerRef, turnsRef, identity, ready, content, virtualControllerRef) {
  const [away, setAway] = useState(false);
  const [hasNewContent, setHasNewContent] = useState(false);
  const following = useRef(true);
  const controls = useRef(null);
  const previousContent = useRef(content);
  useLayoutEffect(() => {
    if (controls.current?.identity === identity) controls.current.setContent(content);
    if (previousContent.current !== content) {
      if (!following.current) setHasNewContent(true);
      else if (content?.at?.(-1)?.author !== "user") controls.current?.followGrowth();
    }
    previousContent.current = content;
  }, [content, identity]);
  useLayoutEffect(() => {
    const node = scrollerRef.current;
    const turns = turnsRef.current;
    if (!ready || !node || !turns) return undefined;
    const saved = readChatReadingState(`scroll:${identity}`);
    following.current = saved?.following ?? true;
    setAway(!following.current);
    setHasNewContent(Boolean(saved && !saved.following && saved.lastMessageId !== content?.at?.(-1)?.id));
    let anchor = null;
    let anchorTop = 0;
    let correcting = false;
    let lifting = false;
    let sentTurnAnchored = false;
    let cancelLift = () => {};
    let scrollFrame = 0;
    let navigationFrame = 0;
    let followFrame = 0;
    let followingGrowth = false;
    let latestContent = content;
    function rememberAnchor() {
      if (!virtualControllerRef?.current) {
        const top = node.getBoundingClientRect().top;
        anchor = [...turns.children].find((child) => child.getBoundingClientRect().bottom > top);
        anchorTop = anchor?.getBoundingClientRect().top ?? 0;
      }
      // A send lift is Outpost's positioning, not the reader's: leaving mid-lift still returns to the latest message.
      rememberChatReadingState(`scroll:${identity}`, { scrollTop: node.scrollTop, following: following.current || sentTurnAnchored, lastMessageId: latestContent?.at?.(-1)?.id });
    }
    function updateScroll() {
      scrollFrame = 0;
      if (node.scrollLeft !== 0) node.scrollLeft = 0;
      if (correcting || lifting || followingGrowth) return;
      following.current = !sentTurnAnchored && conversationIsNearBottom(node);
      setAway(!conversationIsNearBottom(node));
      if (following.current) setHasNewContent(false);
      rememberAnchor();
    }
    function onScroll() {
      if (!scrollFrame) scrollFrame = requestAnimationFrame(updateScroll);
    }
    function onResize() {
      if (node.scrollLeft !== 0) node.scrollLeft = 0;
      if (lifting) return;
      correcting = true;
      if (following.current) pinConversationToBottom(node);
      else if (!virtualControllerRef?.current && anchor?.isConnected) node.scrollTop += anchor.getBoundingClientRect().top - anchorTop;
      rememberAnchor();
      setAway(!conversationIsNearBottom(node));
      correcting = false;
    }
    // The section is vertically scrollable but must never pan sideways. Hidden
    // overflow still scrolls from a trackpad's horizontal wheel component, so
    // cancel horizontal-dominant wheel input instead of letting it accumulate
    // a stuck offset that clips the thread on both edges. Tables and code
    // blocks that can still scroll that way keep the gesture.
    function onWheel(event) {
      if (event.deltaX === 0 || Math.abs(event.deltaX) < Math.abs(event.deltaY)) return;
      if (!wheelScrollsNestedSideways(event.target, node, event.deltaX)) event.preventDefault();
    }
    controls.current = {
      identity,
      setContent(next) { latestContent = next; },
      followGrowth() {
        if (!following.current) return;
        cancelAnimationFrame(followFrame);
        followingGrowth = true;
        let stableFrames = 0;
        let attempts = 0;
        function settle() {
          const distance = node.scrollHeight - node.scrollTop - node.clientHeight;
          pinConversationToBottom(node);
          stableFrames = Math.abs(distance) < 1 ? stableFrames + 1 : 0;
          if (++attempts < 20 && stableFrames < 3) followFrame = requestAnimationFrame(settle);
          else { followingGrowth = false; rememberAnchor(); }
        }
        followFrame = requestAnimationFrame(settle);
      },
      navigate(messageId, { smooth = true } = {}) {
        const controller = virtualControllerRef?.current;
        const offset = controller?.offsetForId(messageId);
        if (offset === null || offset === undefined) return;
        cancelLift();
        cancelAnimationFrame(followFrame);
        followingGrowth = false;
        cancelAnimationFrame(navigationFrame);
        sentTurnAnchored = false;
        following.current = false;
        lifting = true;
        setAway(true);
        const proxy = { getBoundingClientRect: () => ({ top: node.getBoundingClientRect().top + offset - node.scrollTop }) };
        cancelLift = scrollTurnToTop(node, proxy, { smooth, onComplete() {
          // Estimates become exact as the destination is mounted and measured.
          let attempts = 0;
          let stableFrames = 0;
          function settle() {
            const turn = [...turns.querySelectorAll("[data-thread-rail-id]")].find((element) => element.dataset.threadRailId === messageId);
            if (turn) {
              const distance = turn.getBoundingClientRect().top - node.getBoundingClientRect().top - conversationTopInset(node);
              scrollTurnToTop(node, turn);
              stableFrames = Math.abs(distance) < 1 ? stableFrames + 1 : 0;
            }
            if (++attempts < 20 && stableFrames < 2) navigationFrame = requestAnimationFrame(settle);
            else {
              const measured = controller.offsetForId(messageId);
              if (!turn && measured !== null) node.scrollTop = Math.max(0, measured - conversationTopInset(node));
              lifting = false;
              rememberAnchor();
            }
          }
          navigationFrame = requestAnimationFrame(() => { navigationFrame = requestAnimationFrame(settle); });
        } });
      },
      lift(turn) {
        cancelLift();
        cancelAnimationFrame(followFrame);
        followingGrowth = false;
        following.current = false;
        sentTurnAnchored = true;
        lifting = true;
        setAway(false);
        setHasNewContent(false);
        cancelLift = scrollTurnToTop(node, turn, { smooth: true, onComplete() {
          lifting = false;
          rememberAnchor();
        } });
      },
      release() {
        cancelLift();
        cancelAnimationFrame(followFrame);
        followingGrowth = false;
        cancelAnimationFrame(navigationFrame);
        lifting = false;
        if (sentTurnAnchored) following.current = conversationIsNearBottom(node);
        sentTurnAnchored = false;
        rememberAnchor();
      },
    };
    function onNavigation(event) {
      if (event.type === "keydown" && !["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) return;
      controls.current?.release();
    }
    const navigationEvents = ["wheel", "touchstart", "pointerdown", "keydown"];
    for (const event of navigationEvents) node.addEventListener(event, onNavigation, { passive: true });
    node.addEventListener("wheel", onWheel, { passive: false });
    if (following.current) pinConversationToBottom(node);
    else node.scrollTop = saved.scrollTop;
    node.scrollLeft = 0;
    rememberAnchor();
    node.addEventListener("scroll", onScroll, { passive: true });
    const observer = new ResizeObserver(onResize);
    observer.observe(turns);
    observer.observe(node);
    return () => {
      // Layout cleanup runs after React has already swapped or removed the DOM:
      // a detached scroller reads scrollTop 0, and a switched chat reads the next
      // chat's geometry. Keep the last state saved while this chat was on screen.
      if (node.isConnected && turns.isConnected) rememberAnchor();
      cancelLift(); cancelAnimationFrame(scrollFrame); cancelAnimationFrame(navigationFrame); cancelAnimationFrame(followFrame); controls.current = null; observer.disconnect(); node.removeEventListener("scroll", onScroll); node.removeEventListener("wheel", onWheel); for (const event of navigationEvents) node.removeEventListener(event, onNavigation);
    };
  }, [identity, ready, scrollerRef, turnsRef, virtualControllerRef]);
  const liftTurn = useCallback((turn) => controls.current?.lift(turn), []);
  const jumpToMessage = useCallback((id, options) => controls.current?.navigate(id, options), []);
  function jumpToLatest() {
    controls.current?.release();
    following.current = true;
    pinConversationToBottom(scrollerRef.current);
    setAway(false);
    setHasNewContent(false);
  }
  return { away, hasNewContent, jumpToLatest, liftTurn, jumpToMessage };
}
