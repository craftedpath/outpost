import test from "node:test";
import assert from "node:assert/strict";
import {
  advanceGroupTurn,
  buildGroupParticipantPrompt,
  createTeamWorkroom,
  ensureGroupReplyMention,
  explicitGroupReplyMentions,
  findTeamWorkroom,
  findGroupReplyMentions,
  groupKey,
  groupName,
  groupParticipants,
  isGroupConversation,
  orderedGroupParticipants,
} from "../src/groupChatUtils.js";

const maven = { id: "maven", name: "Maven", color: "#f2a337", shape: "round" };
const researcher = { id: "researcher", name: "Researcher", color: "#55c7b7", shape: "drop" };

test("group conversations use a stable participant key", () => {
  assert.equal(groupKey(["researcher", "maven", "maven"]), "maven:researcher");
});

test("team workrooms can be created and found regardless of selection order", () => {
  const group = createTeamWorkroom([maven, researcher], "group-1");
  assert.equal(isGroupConversation(group), true);
  assert.equal(group.project, false);
  assert.equal(group.workroom, true);
  assert.equal(group.title, "Team workroom");
  assert.equal(group.name, "Team workroom");
  assert.equal(findTeamWorkroom([maven, researcher, group], ["researcher", "maven"]), group);
  assert.deepEqual(groupParticipants(group, [maven, researcher, group]), [maven, researcher]);
});

test("team workrooms can keep an internal coordination name", () => {
  const workroom = createTeamWorkroom([maven, researcher], "workroom-1", "Launch planning");
  assert.equal(workroom.name, "Launch planning");
  assert.equal(workroom.nameSource, "custom");
  assert.deepEqual(workroom.participantIds, ["maven", "researcher"]);
});

test("long group names stay compact", () => {
  assert.equal(groupName([maven, researcher, { id: "writer", name: "Writer" }, { id: "planner", name: "Planner" }]), "Maven, Researcher +2");
});

test("mentioned teammates speak first without changing the group roster", () => {
  const group = createTeamWorkroom([maven, researcher], "group-1");
  assert.deepEqual(
    orderedGroupParticipants(group, [maven, researcher, group], [{ id: "researcher" }]).map((participant) => participant.id),
    ["researcher", "maven"],
  );
  assert.deepEqual(group.participantIds, ["maven", "researcher"]);
});

test("later group participants receive completed replies and coordination guidance", () => {
  const prompt = buildGroupParticipantPrompt({
    userPrompt: "What is the point of this group chat?",
    participants: [maven, researcher],
    participant: researcher,
    replies: [{ participantId: "maven", participantName: "Maven", text: "We can split the work instead of switching chats." }],
  });
  assert.match(prompt, /Maven: We can split the work instead of switching chats\./);
  assert.match(prompt, /Build on the useful parts/);
  assert.match(prompt, /Do not repeat/);
  assert.match(prompt, /You are Researcher/);
});

test("group participant prompts carry no canvas-owner contract", () => {
  const prompt = buildGroupParticipantPrompt({
    userPrompt: "Produce one client report.",
    participants: [maven, researcher],
    participant: researcher,
    replies: [{ participantId: "maven", participantName: "Maven", text: "The findings are validated." }],
  });
  assert.doesNotMatch(prompt, /final canvas|present_canvas|deliverable/);
});

test("the first group participant is not given fabricated earlier replies", () => {
  const prompt = buildGroupParticipantPrompt({
    userPrompt: "Hello",
    participants: [maven, researcher],
    participant: maven,
  });
  assert.doesNotMatch(prompt, /Teammate replies in this round/);
  assert.match(prompt, /If the user asked you to involve another teammate/);
});

test("an asked teammate answers next, then one closing turn, then the round stops", () => {
  const asked = advanceGroupTurn({
    remainingParticipantIds: ["researcher", "writer"],
    lastText: "@Researcher what is the first deliverable?",
    speakerId: "maven",
    participants: [maven, researcher, { id: "writer", name: "Writer" }],
  });
  assert.deepEqual(asked, {
    nextId: "researcher",
    remainingIds: ["writer"],
    followUpsUsed: 0,
    phase: "answer",
  });

  const afterOpening = advanceGroupTurn({
    remainingParticipantIds: [],
    lastText: "@Maven Deal?",
    speakerId: "researcher",
    participants: [maven, researcher],
    followUpsUsed: 0,
  });
  assert.equal(afterOpening.nextId, "maven");
  assert.equal(afterOpening.phase, "close");
  assert.equal(afterOpening.followUpsUsed, 1);

  const afterClose = advanceGroupTurn({
    remainingParticipantIds: [],
    lastText: "@Researcher Deal. What else do you need?",
    speakerId: "maven",
    participants: [maven, researcher],
    followUpsUsed: 1,
  });
  assert.equal(afterClose.nextId, null);
  assert.equal(afterClose.phase, "done");
});

test("a closing turn must answer and not ask again", () => {
  const prompt = buildGroupParticipantPrompt({
    userPrompt: "Director, ask intern a question.",
    participants: [maven, researcher],
    participant: maven,
    replies: [{ participantId: "researcher", participantName: "Researcher", text: "Deal?" }],
    phase: "close",
  });
  assert.match(prompt, /Do not ask a new question/);
});

test("group reply mentions resolve real teammates and include the at-sign in the badge range", () => {
  assert.deepEqual(
    findGroupReplyMentions("@Maven is right. Researcher can add the evidence.", "researcher", [maven, researcher]),
    [{ id: "maven", name: "Maven", start: 0, end: 6 }],
  );
  assert.deepEqual(
    findGroupReplyMentions("Got it. I've asked @Intern to open a browser.", "director", [
      { id: "director", name: "Director" },
      { id: "intern", name: "Intern" },
    ]),
    [{ id: "intern", name: "Intern", start: 19, end: 26 }],
  );
  assert.deepEqual(
    findGroupReplyMentions("@Reporting Analyst: the comparison is ready.", "project-manager", [
      { id: "project-manager", name: "Project Manager" },
      { id: "reporting-analyst", name: "Reporting Analyst" },
    ]),
    [{ id: "reporting-analyst", name: "Reporting Analyst", start: 0, end: "@Reporting Analyst".length }],
  );
});

test("explicit group mention fallback does not turn role words into teammate chips", () => {
  const text = "@Reporting Analyst: I gathered the delivery history for the reporting window.";
  assert.deepEqual(
    explicitGroupReplyMentions(text, "project-manager", [
      { id: "project-manager", name: "Project Manager" },
      { id: "reporting-analyst", name: "Reporting Analyst" },
    ]),
    [{ id: "reporting-analyst", name: "Reporting Analyst", start: 0, end: "@Reporting Analyst".length }],
  );
});

test("group reply mentions also recognize natural teammate names", () => {
  assert.deepEqual(
    findGroupReplyMentions("I agree with Maven on this.", "researcher", [maven, researcher]),
    [{ id: "maven", name: "Maven", start: 13, end: 18 }],
  );
  assert.deepEqual(
    findGroupReplyMentions("Dwight should check what Jim is up to.", "michael", [
      { id: "dwight", name: "Dwight Schrute" },
      { id: "jim", name: "Jim Halpert" },
      { id: "michael", name: "Michael Scott" },
    ]),
    [
      { id: "dwight", name: "Dwight Schrute", start: 0, end: 6 },
      { id: "jim", name: "Jim Halpert", start: 25, end: 28 },
    ],
  );
});

test("a later group reply is guaranteed to tag the teammate it builds on", () => {
  assert.deepEqual(
    ensureGroupReplyMention("I can add the supporting evidence.", "researcher", [maven, researcher], [
      { participantId: "maven", participantName: "Maven", text: "Start with the recommendation." },
    ]),
    {
      text: "@Maven I can add the supporting evidence.",
      inlineMentions: [{ id: "maven", name: "Maven", start: 0, end: 6 }],
    },
  );
});

test("an existing group tag is preserved instead of duplicated", () => {
  assert.deepEqual(
    ensureGroupReplyMention("@Maven I can add the supporting evidence.", "researcher", [maven, researcher], [
      { participantId: "maven", participantName: "Maven", text: "Start with the recommendation." },
    ]),
    {
      text: "@Maven I can add the supporting evidence.",
      inlineMentions: [{ id: "maven", name: "Maven", start: 0, end: 6 }],
    },
  );
});
