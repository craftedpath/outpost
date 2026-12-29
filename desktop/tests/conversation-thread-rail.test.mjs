import assert from "node:assert/strict";
import test from "node:test";
import { railIndexForScroll, railMessageText, threadRailExchanges, truncateRailText } from "../src/conversationThreadRail.js";

test("user turns group the following reply for the rail tooltip", () => {
  const exchanges = threadRailExchanges([
    { id: "u1", author: "user", text: "Does pi handle compaction?" },
    { id: "b1", author: "bot", text: "Yes. Pi handles automatic context compaction, and it is enabled by default in the installed version." },
    { id: "u2", author: "user", text: "What changed?" },
    { id: "b2", author: "bot", text: "Added the rail." },
  ]);
  assert.equal(exchanges.length, 2);
  assert.equal(exchanges[0].id, "u1");
  assert.equal(exchanges[0].targetId, "u1");
  assert.match(exchanges[0].title, /Does pi handle compaction/);
  assert.match(exchanges[0].excerpt, /Yes\. Pi handles automatic/);
  assert.equal(exchanges[1].id, "u2");
});

test("leading assistant messages still get a rail entry", () => {
  const exchanges = threadRailExchanges([
    { id: "b1", author: "bot", text: "Ready when you are." },
    { id: "u1", author: "user", text: "Go" },
  ]);
  assert.equal(exchanges.length, 2);
  assert.equal(exchanges[0].targetId, "b1");
  assert.equal(exchanges[1].targetId, "u1");
});

test("work transcripts contribute their final text to the rail", () => {
  const message = {
    id: "b1",
    author: "bot",
    text: "",
    work: { items: [{ id: "t1", type: "message", phase: "final", text: "Finished the **migration**." }] },
  };
  assert.equal(railMessageText(message), "Finished the migration.");
  assert.equal(truncateRailText("hello world", 5), "hell…");
});

test("scroll fractions map to the first and last exchanges", () => {
  assert.equal(railIndexForScroll({ scrollTop: 0, scrollHeight: 2000, clientHeight: 800, count: 5 }), 0);
  assert.equal(railIndexForScroll({ scrollTop: 1200, scrollHeight: 2000, clientHeight: 800, count: 5 }), 4);
  assert.equal(railIndexForScroll({ count: 0 }), -1);
});
