import test from "node:test";
import assert from "node:assert/strict";
import {
  applyConversationReplySpace,
  conversationIsNearBottom,
  conversationScrollKey,
  conversationReplySpacePx,
  conversationTopInset,
  measureTurnHeight,
  replyReservePx,
  scrollTurnToTop,
  shouldPinConversationOnUpdate,
  turnHasLeftTheTop,
} from "../src/conversationScroll.js";

test("scroll identity distinguishes chats within one codebase and initial history hydration", () => {
  const empty = { id: "codebase", messages: [] };
  const first = { ...empty, messages: [{ id: "first-user" }] };
  const second = { ...empty, messages: [{ id: "other-user" }] };
  assert.notEqual(conversationScrollKey(empty), conversationScrollKey(first));
  assert.notEqual(conversationScrollKey(first), conversationScrollKey(second));
  assert.equal(conversationScrollKey(first), conversationScrollKey({ ...first, messages: [...first.messages, { id: "reply", text: "Streaming" }] }));
  assert.equal(conversationScrollKey(null), null);
});

test("a conversation pins when switching threads or already near the bottom", () => {
  const node = { scrollHeight: 800, scrollTop: 700, clientHeight: 90 };
  assert.equal(shouldPinConversationOnUpdate({ switchedThread: true, node: { scrollHeight: 800, scrollTop: 0, clientHeight: 90 } }), true);
  assert.equal(shouldPinConversationOnUpdate({ switchedThread: false, node }), true);
  assert.equal(shouldPinConversationOnUpdate({ switchedThread: false, node: { scrollHeight: 800, scrollTop: 200, clientHeight: 90 } }), false);
});

test("near-bottom uses an 80px leash", () => {
  assert.equal(conversationIsNearBottom({ scrollHeight: 400, scrollTop: 280, clientHeight: 20 }), false);
  assert.equal(conversationIsNearBottom({ scrollHeight: 400, scrollTop: 310, clientHeight: 20 }), true);
});

test("reply reserve fills the viewport under the user turn and above the dock", () => {
  assert.equal(replyReservePx(600, 80, 0, 175), 345);
  assert.equal(replyReservePx(654, 80, 54, 175), 345);
  assert.equal(replyReservePx(200, 180, 0, 175), 0);
  assert.equal(replyReservePx(600, 0, 0, 175), 425);
});

test("sent turns and scroll tracking use the transparent header inset", (t) => {
  const original = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ scrollPaddingTop: "54px" });
  t.after(() => {
    if (original) globalThis.getComputedStyle = original;
    else delete globalThis.getComputedStyle;
  });
  const scroller = {
    scrollTop: 240,
    getBoundingClientRect: () => ({ top: 0 }),
  };
  const turn = { getBoundingClientRect: () => ({ top: 122 }) };

  assert.equal(conversationTopInset(scroller), 54);
  scrollTurnToTop(scroller, turn);
  assert.equal(scroller.scrollTop, 308);
  assert.equal(turnHasLeftTheTop(scroller, turn), false);
  assert.equal(turnHasLeftTheTop(scroller, { getBoundingClientRect: () => ({ top: 135 }) }), true);

  scrollTurnToTop(scroller, { getBoundingClientRect: () => ({ top: 54 }) });
  assert.equal(scroller.scrollTop, 308);
});

test("a sent turn lifts to the actual top of the conversation", () => {
  const scroller = {
    scrollTop: 240,
    getBoundingClientRect: () => ({ top: 54 }),
  };
  const turn = { getBoundingClientRect: () => ({ top: 122 }) };

  scrollTurnToTop(scroller, turn);

  assert.equal(scroller.scrollTop, 308);
});

test("turn height includes the reply up to the spacer, not just the user bubble", () => {
  const scroller = { getBoundingClientRect: () => ({ bottom: 800 }) };
  const turn = { getBoundingClientRect: () => ({ top: 54, height: 80 }) };
  const spacer = { getBoundingClientRect: () => ({ top: 430 }) };

  assert.equal(measureTurnHeight(scroller, turn, spacer), 376);
  assert.equal(turn.getBoundingClientRect().height, 80);
});

test("reply space shrinks as the response grows so the thread cannot scroll past it", (t) => {
  const original = globalThis.getComputedStyle;
  globalThis.getComputedStyle = () => ({ scrollPaddingTop: "54px", paddingTop: "88px", paddingBottom: "175px" });
  t.after(() => {
    if (original) globalThis.getComputedStyle = original;
    else delete globalThis.getComputedStyle;
  });

  const scroller = {
    clientHeight: 654,
    getBoundingClientRect: () => ({ bottom: 654 }),
  };
  const turn = { getBoundingClientRect: () => ({ top: 54, height: 80 }) };
  const spacer = { style: { height: "0px" }, getBoundingClientRect: () => ({ top: 134 }) };

  assert.equal(conversationReplySpacePx(scroller, turn, spacer), 345);
  assert.equal(applyConversationReplySpace(scroller, turn, spacer), 345);
  assert.equal(spacer.style.height, "345px");

  spacer.getBoundingClientRect = () => ({ top: 430 });
  assert.equal(conversationReplySpacePx(scroller, turn, spacer), 49);
  assert.equal(applyConversationReplySpace(scroller, turn, spacer), 49);
  assert.equal(spacer.style.height, "49px");

  spacer.getBoundingClientRect = () => ({ top: 600 });
  assert.equal(applyConversationReplySpace(scroller, turn, spacer), 0);
  assert.equal(spacer.style.height, "0px");

  assert.equal(applyConversationReplySpace(scroller, null, spacer), 0);
  assert.equal(spacer.style.height, "0px");
});

test("send animation uses a short ease-out and can be interrupted", (t) => {
  const originals = { getComputedStyle: globalThis.getComputedStyle, requestAnimationFrame: globalThis.requestAnimationFrame, cancelAnimationFrame: globalThis.cancelAnimationFrame };
  t.after(() => { for (const [key,value] of Object.entries(originals)) { if (value) globalThis[key]=value; else delete globalThis[key]; } });
  globalThis.getComputedStyle = () => ({ scrollPaddingTop:'126px', getPropertyValue: key => key === '--duration-fast' ? '.25s' : 'cubic-bezier(0.22, 1, 0.36, 1)' });
  let frame, cancelled=false, completed=false;
  globalThis.requestAnimationFrame = fn => { frame=fn; return 1; };
  globalThis.cancelAnimationFrame = () => {cancelled=true;};
  const node={scrollTop:0,getBoundingClientRect:()=>({top:0})};
  const started=performance.now();
  const cancel=scrollTurnToTop(node,{getBoundingClientRect:()=>({top:626})},{smooth:true,onComplete:()=>{completed=true;}});
  assert.equal(node.scrollTop,0);
  frame(started+500);
  assert.ok(node.scrollTop<1,"a busy render must not skip the opening frames");
  frame(started+625);
  assert.ok(node.scrollTop>250 && node.scrollTop<500,'ease-out travels quickly and settles gently');
  frame(started+760);
  assert.equal(node.scrollTop,500);assert.equal(completed,true);
  cancel();assert.equal(cancelled,true);
});
