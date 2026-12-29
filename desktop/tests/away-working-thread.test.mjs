import test from "node:test";
import assert from "node:assert/strict";
import { awayWorkingConversation, conversationHeaderStatus, conversationSidebarStatus, conversationWorkingLabel } from "../src/awayWorkingThread.js";
import { createTeamWorkroom } from "../src/groupChatUtils.js";

const director = { id: "director", name: "Director", status: "working" };
const intern = { id: "intern", name: "Intern", status: "idle" };
const group = {
  ...createTeamWorkroom([director, intern], "group-1"),
  status: "working",
  groupTurn: { activeParticipantId: "director" },
};

test("a teammate working in a group is away from their own thread", () => {
  assert.equal(awayWorkingConversation(director, [director, intern, group]), group);
  assert.equal(awayWorkingConversation(intern, [director, intern, group]), null);
  assert.equal(awayWorkingConversation(group, [director, intern, group]), null);
});

test("a teammate working in their own thread is not away", () => {
  assert.equal(awayWorkingConversation({ ...director, status: "working" }, [director, intern]), null);
});

test("labels say the work is in another thread", () => {
  assert.equal(conversationWorkingLabel(director, [director, intern, group]), "Working in another thread");
  assert.equal(conversationWorkingLabel(director, [director, intern, group], { preview: true }), "Working in another thread");
  assert.equal(conversationWorkingLabel({ ...director, status: "working" }, [director]), "Working now");
  assert.equal(conversationWorkingLabel({ ...director, status: "working" }, [director], { preview: true }), "Working…");
  assert.equal(conversationHeaderStatus({ ...director, status: "working" }, [director]), "");
  assert.equal(conversationHeaderStatus(director, [director, intern, group]), "Working in another thread");
  assert.equal(conversationHeaderStatus({ ...director, status: "needs-input" }, [director]), "Needs input");
});

test("sidebar status maps teammate state to a compact colored-dot tone", () => {
  assert.deepEqual(conversationSidebarStatus(director, [director, intern, group]), {
    tone: "working",
    label: "Working in another thread",
  });
  assert.deepEqual(conversationSidebarStatus({ ...intern, status: "working" }, [intern]), {
    tone: "working",
    label: "Working",
  });
  assert.deepEqual(conversationSidebarStatus({ ...intern, status: "needs-input" }, [intern]), {
    tone: "needs-input",
    label: "Needs input",
  });
  assert.deepEqual(conversationSidebarStatus(intern, [intern]), { tone: "idle", label: "Idle" });
  assert.deepEqual(conversationSidebarStatus({
    ...intern,
    chatArchives: [{ id: "archived-needs-input", status: "needs-input" }],
  }, [intern]), {
    tone: "needs-input",
    label: "Needs input in a previous chat",
  });
});

test("a pending live permission shows as needs approval even while the run is still working", () => {
  const permission = { id: "c1", author: "choice", choiceStatus: "pending", livePermission: true, runId: "r1" };
  assert.deepEqual(conversationSidebarStatus({ id: "a", status: "working", messages: [permission] }), { tone: "needs-input", label: "Needs approval" });
  assert.deepEqual(
    conversationSidebarStatus({ id: "a", status: "idle", previousChats: [{ id: "p", status: "working", messages: [permission] }] }),
    { tone: "needs-input", label: "Needs input in a previous chat" },
  );
  assert.deepEqual(conversationSidebarStatus({ id: "a", status: "working", messages: [{ ...permission, choiceStatus: "answered" }] }), { tone: "working", label: "Working" });
});
