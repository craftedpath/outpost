import test from "node:test";
import assert from "node:assert/strict";
import { activityHeadingTimestamp, formatActivityTimestamp, formatCanvasTimestamp, formatSidebarTimestamp, lastVisibleMessage, sidebarLastMessageTime, stampNewMessages } from "../src/messageTime.js";

test("lastVisibleMessage skips system notes", () => {
  assert.equal(lastVisibleMessage([]), null);
  assert.equal(lastVisibleMessage([
    { id: "u1", author: "user" },
    { id: "s1", author: "system" },
  ]).id, "u1");
});

test("lastVisibleMessage skips private handoff replies", () => {
  assert.equal(lastVisibleMessage([
    { id: "delegated-1", runId: "run-ask", author: "delegation", text: "Status please", handoff: { id: "h1" } },
    { id: "stream-run-ask", author: "bot", text: "Capabilities I'm the executor." },
  ]).id, "delegated-1");
});

test("stampNewMessages only timestamps newly appended messages", () => {
  const previous = [{ id: "old", author: "bot" }];
  const next = [...previous, { id: "new", author: "user", time: "Now" }];
  const stamped = stampNewMessages(previous, next, new Date("2026-08-17T20:27:00.000Z"));
  assert.equal(stamped[0].createdAt, undefined);
  assert.equal(stamped[1].createdAt, "2026-08-17T20:27:00.000Z");
  assert.equal(stampNewMessages(previous, previous), previous);
});

test("formatSidebarTimestamp uses clock time today and compact dates later", () => {
  const now = new Date("2026-08-17T20:27:00.000Z");
  const today = formatSidebarTimestamp("2026-08-17T16:05:00.000Z", now);
  assert.match(today, /\d{1,2}:\d{2}/);
  assert.equal(formatSidebarTimestamp("2026-08-16T16:05:00.000Z", now), "Yesterday");
  assert.match(formatSidebarTimestamp("2026-08-14T16:05:00.000Z", now), /Fri|Thu|Wed|Tue|Mon|Sat|Sun/);
  assert.match(formatSidebarTimestamp("2026-07-01T16:05:00.000Z", now), /Jul/);
  assert.equal(formatSidebarTimestamp("not-a-date", now), "");
});

test("formatCanvasTimestamp keeps time today and adds a date later", () => {
  const now = new Date("2026-08-19T20:27:00.000Z");
  const today = formatCanvasTimestamp("2026-08-19T19:24:00.000Z", now);
  assert.match(today, /\d{1,2}:\d{2}/);
  assert.doesNotMatch(today, /Aug/);
  const earlier = formatCanvasTimestamp("2026-08-17T19:24:00.000Z", now);
  assert.match(earlier, /Aug/);
  assert.match(earlier, /\d{1,2}:\d{2}/);
  const lastYear = formatCanvasTimestamp("2025-12-01T19:24:00.000Z", now);
  assert.match(lastYear, /2025/);
  assert.equal(formatCanvasTimestamp("not-a-date", now), "");
});

test("activity heading timestamps stay clock-style and skip Now", () => {
  assert.match(formatActivityTimestamp("2026-08-17T16:05:00.000Z"), /\d{1,2}:\d{2}/);
  assert.match(activityHeadingTimestamp({ createdAt: "2026-08-17T16:05:00.000Z" }), /\d{1,2}:\d{2}/);
  assert.equal(activityHeadingTimestamp({ time: "Now" }), "");
  assert.equal(activityHeadingTimestamp({ time: "4:05 PM" }), "4:05 PM");
});

test("sidebarLastMessageTime reads the last stamped visible message", () => {
  assert.equal(sidebarLastMessageTime({ messages: [] }), "");
  const time = sidebarLastMessageTime({
    messages: [{ id: "b1", author: "bot", createdAt: "2026-08-17T16:05:00.000Z" }],
  }, new Date("2026-08-17T20:27:00.000Z"));
  assert.match(time, /\d{1,2}:\d{2}/);
});

test("clock times follow a time zone change while the app runs", () => {
  const before = process.env.TZ;
  const value = "2026-08-17T20:27:00.000Z";
  try {
    for (const zone of ["America/New_York", "Asia/Tokyo"]) {
      process.env.TZ = zone;
      assert.equal(formatActivityTimestamp(value), new Date(value).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }));
    }
  } finally {
    if (before === undefined) delete process.env.TZ;
    else process.env.TZ = before;
  }
});
