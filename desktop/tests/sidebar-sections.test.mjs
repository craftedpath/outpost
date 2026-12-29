import assert from "node:assert/strict";
import test from "node:test";
import {
  appendBotToSidebarGroup,
  createSidebarSection,
  deleteSidebarSection,
  groupBotsBySection,
  moveBotToSection,
  moveSidebarSection,
  normalizeSections,
  renameSidebarSection,
  reorderSidebarBots,
  uniqueSectionName,
  resolveTeammateSection,
} from "../src/sidebarSections.js";

test("normalizeSections drops empty and duplicate ids", () => {
  assert.deepEqual(normalizeSections([
    { id: "front", name: "Front door" },
    { id: "front", name: "Duplicate" },
    { id: "", name: "Nope" },
    { name: "Missing id" },
  ]), [{ id: "front", name: "Front door" }]);
});

test("uniqueSectionName increments colliding names", () => {
  const sections = [{ id: "a", name: "New section" }];
  assert.equal(uniqueSectionName(sections, "New section"), "New section 2");
  assert.equal(uniqueSectionName(sections, "Delivery"), "Delivery");
});

test("groupBotsBySection keeps unknown section ids in Unassigned", () => {
  const sections = [{ id: "ops", name: "Ops" }];
  const grouped = groupBotsBySection([
    { id: "director", name: "Director", sectionId: "ops" },
    { id: "sentry", name: "Sentry", sectionId: "missing" },
    { id: "warden", name: "Warden" },
  ], sections);
  assert.deepEqual(grouped.groups[0].bots.map((bot) => bot.id), ["director"]);
  assert.deepEqual(grouped.unassigned.map((bot) => bot.id), ["sentry", "warden"]);
});

test("create, rename, and move keep section membership", () => {
  const created = createSidebarSection([], { id: "delivery", name: "Delivery" });
  assert.equal(created.name, "Delivery");
  const renamed = renameSidebarSection([created], "delivery", "  Shipping  ");
  assert.equal(renamed[0].name, "Shipping");
  const moved = moveBotToSection([{ id: "pm", sectionId: "" }], "pm", "delivery");
  assert.equal(moved[0].sectionId, "delivery");
  assert.equal(moveBotToSection(moved, "pm", "").at(0).sectionId, "");
});

test("deleteSidebarSection removes the group and unassigns teammates", () => {
  const sections = [
    { id: "ops", name: "Ops" },
    { id: "risk", name: "Risk & Stewardship" },
  ];
  const bots = [
    { id: "director", sectionId: "ops" },
    { id: "steward", sectionId: "risk" },
    { id: "warden", sectionId: "" },
  ];
  const deleted = deleteSidebarSection(sections, bots, "risk");
  assert.deepEqual(deleted.sections.map((section) => section.id), ["ops"]);
  assert.equal(deleted.bots.find((bot) => bot.id === "steward")?.sectionId, "");
  assert.equal(deleted.bots.find((bot) => bot.id === "director")?.sectionId, "ops");
  assert.equal(deleted.bots.find((bot) => bot.id === "warden")?.sectionId, "");
  assert.deepEqual(deleteSidebarSection(sections, bots, "").sections, sections);
});

test("resolveTeammateSection matches existing names, creates missing ones, and unassigns", () => {
  const sections = [{ id: "ops", name: "Ops" }];
  assert.equal(resolveTeammateSection(sections, "Ops").sectionId, "ops");
  assert.equal(resolveTeammateSection(sections, "ops").created, null);
  assert.equal(resolveTeammateSection(sections, "Unassigned").sectionId, "");
  const created = resolveTeammateSection(sections, "Delivery");
  assert.equal(created.section.name, "Delivery");
  assert.ok(created.created?.id);
});

test("reorderSidebarBots moves a teammate before or after another in the same group", () => {
  const bots = [
    { id: "a", sectionId: "ops" },
    { id: "x", sectionId: "" },
    { id: "b", sectionId: "ops" },
    { id: "c", sectionId: "ops" },
  ];
  const sections = [{ id: "ops", name: "Ops" }];
  assert.deepEqual(reorderSidebarBots(bots, "c", "a", "before", { sections }).map((bot) => bot.id), ["c", "a", "x", "b"]);
  assert.deepEqual(reorderSidebarBots(bots, "a", "c", "after", { sections }).map((bot) => bot.id), ["x", "b", "c", "a"]);
  assert.equal(reorderSidebarBots(bots, "a", "a", "before", { sections }), bots);
});

test("reorderSidebarBots can drop a teammate into another section", () => {
  const sections = [{ id: "ops", name: "Ops" }, { id: "risk", name: "Risk" }];
  const bots = [
    { id: "a", sectionId: "ops" },
    { id: "b", sectionId: "risk" },
    { id: "c", sectionId: "ops" },
  ];
  const next = reorderSidebarBots(bots, "c", "b", "before", { sections });
  assert.equal(next.find((bot) => bot.id === "c")?.sectionId, "risk");
  assert.deepEqual(next.map((bot) => bot.id), ["a", "c", "b"]);
});

test("reorderSidebarBots does not mix private team workrooms and teammates", () => {
  const bots = [
    { id: "p", kind: "group", participantIds: ["a"] },
    { id: "a", sectionId: "" },
  ];
  assert.equal(reorderSidebarBots(bots, "a", "p", "before"), bots);
  assert.equal(reorderSidebarBots(bots, "p", "a", "after"), bots);
});

test("appendBotToSidebarGroup moves a teammate to the end of a group", () => {
  const sections = [{ id: "ops", name: "Ops" }];
  const bots = [
    { id: "a", sectionId: "ops" },
    { id: "x", sectionId: "" },
    { id: "b", sectionId: "ops" },
  ];
  const appended = appendBotToSidebarGroup(bots, "a", "ops", sections);
  assert.deepEqual(appended.map((bot) => bot.id), ["x", "b", "a"]);
  const moved = appendBotToSidebarGroup(bots, "x", "ops", sections);
  assert.equal(moved.find((bot) => bot.id === "x")?.sectionId, "ops");
  assert.deepEqual(moved.map((bot) => bot.id), ["a", "b", "x"]);
});

test("moveSidebarSection reorders groups and no-ops at the edges", () => {
  const sections = [
    { id: "lead", name: "Leadership" },
    { id: "exec", name: "Execution" },
    { id: "ops", name: "Ops" },
  ];
  assert.deepEqual(moveSidebarSection(sections, "exec", "up").map((section) => section.id), ["exec", "lead", "ops"]);
  assert.deepEqual(moveSidebarSection(sections, "exec", "down").map((section) => section.id), ["lead", "ops", "exec"]);
  assert.equal(moveSidebarSection(sections, "lead", "up"), sections);
  assert.equal(moveSidebarSection(sections, "ops", "down"), sections);
  assert.equal(moveSidebarSection(sections, "missing", "up"), sections);
});
