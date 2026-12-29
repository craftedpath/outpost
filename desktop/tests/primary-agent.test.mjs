import assert from "node:assert/strict";
import test from "node:test";
import {
  ensurePrimaryAgent,
  isPrimaryAgent,
  isReservedPrimaryAgentId,
  PRIMARY_AGENT_DEFAULTS,
  PRIMARY_AGENT_ID,
  PRIMARY_AGENT_ROLE,
  PRIMARY_AGENT_VERSION,
  withoutPrimaryAgentRole,
  dropExtraWorkTeammates,
} from "../src/primaryAgent.js";

test("a fresh workspace starts with the built-in primary agent", () => {
  const teammates = ensurePrimaryAgent([], () => ({ ...PRIMARY_AGENT_DEFAULTS }));

  assert.equal(teammates.length, 1);
  assert.equal(teammates[0].id, PRIMARY_AGENT_ID);
  assert.equal(teammates[0].name, "Outpost");
  assert.match(teammates[0].role, /Work the user's Todos and Projects directly/);
  assert.equal(teammates[0].color, "#f3eee6");
  assert.equal(teammates[0].shape, "cloud");
  assert.equal(teammates[0].workspaceRole, PRIMARY_AGENT_ROLE);
  assert.equal(teammates[0].primaryAgentVersion, PRIMARY_AGENT_VERSION);
  assert.equal(isPrimaryAgent(teammates[0]), true);
});

test("an existing primary agent can be renamed and customized", () => {
  const existing = {
    id: PRIMARY_AGENT_ID,
    name: "Chief of Staff",
    color: "#a8d4b8",
    shape: "hex",
    workspaceRole: PRIMARY_AGENT_ROLE,
    primaryAgentVersion: PRIMARY_AGENT_VERSION,
  };
  const teammates = ensurePrimaryAgent([existing], () => {
    throw new Error("should not create another primary agent");
  });

  assert.deepEqual(teammates, [existing]);
});

test("the initial appearance upgrade preserves the primary agent name", () => {
  const teammates = ensurePrimaryAgent([{
    id: PRIMARY_AGENT_ID,
    name: "Coordinator",
    color: "#f4c7a8",
    shape: "round",
    workspaceRole: PRIMARY_AGENT_ROLE,
  }], () => null);

  assert.equal(teammates[0].name, "Coordinator");
  assert.equal(teammates[0].color, PRIMARY_AGENT_DEFAULTS.color);
  assert.equal(teammates[0].shape, PRIMARY_AGENT_DEFAULTS.shape);
  assert.equal(teammates[0].primaryAgentVersion, PRIMARY_AGENT_VERSION);
});

test("only one teammate keeps the protected primary role", () => {
  const teammates = ensurePrimaryAgent([
    { id: "lead", name: "Lead", workspaceRole: PRIMARY_AGENT_ROLE, primaryAgentVersion: PRIMARY_AGENT_VERSION },
    { id: "copy", name: "Lead copy", workspaceRole: PRIMARY_AGENT_ROLE, primaryAgentVersion: PRIMARY_AGENT_VERSION },
  ], () => null);

  assert.equal(teammates.filter(isPrimaryAgent).length, 1);
  assert.equal(teammates[1].workspaceRole, undefined);
  assert.equal(teammates[1].primaryAgentVersion, undefined);
});

test("legacy Orchestrator workspaces migrate to the primary role without losing their agent", () => {
  const legacy = {
    id: "orbit-orchestrator",
    name: "Orchestrator",
    color: "#f3eee6",
    shape: "cloud",
    workspaceRole: "orchestrator",
    orchestratorVersion: 1,
    threadId: "thread-1",
  };
  assert.equal(isPrimaryAgent(legacy), true);
  assert.equal(isReservedPrimaryAgentId(legacy.id), true);
  assert.equal(isReservedPrimaryAgentId("someone-else"), false);

  const teammates = ensurePrimaryAgent([legacy, { id: "helper", name: "Helper" }], () => {
    throw new Error("legacy agents must be recognized, not recreated");
  });

  assert.equal(teammates.length, 2);
  assert.equal(teammates[0].id, "orbit-orchestrator", "the stored id stays stable so threads keep working");
  assert.equal(teammates[0].name, "Outpost", "the old default name migrates to Outpost");
  assert.equal(teammates[0].threadId, "thread-1");
  assert.equal(teammates[0].workspaceRole, PRIMARY_AGENT_ROLE);
  assert.equal(teammates[0].primaryAgentVersion, PRIMARY_AGENT_VERSION);
  assert.equal("orchestratorVersion" in teammates[0], false);
  assert.equal(teammates[0].color, "#f3eee6", "same version means no appearance reset");
});

test("a renamed legacy Orchestrator keeps the user's name, title, and instructions", () => {
  const custom = { id: "orbit-orchestrator", name: "Mission Control", title: "Workspace lead", role: "Custom instructions.", workspaceRole: "orchestrator", orchestratorVersion: 1 };
  const [agent] = ensurePrimaryAgent([custom], () => null);
  assert.equal(agent.name, "Mission Control");
  assert.equal(agent.title, "Your agent", "the old default title still migrates");
  assert.equal(agent.role, "Custom instructions.");
  const [fresh] = ensurePrimaryAgent([{ ...custom, name: "Outpost", workspaceRole: "primary", primaryAgentVersion: 1, title: "Workspace lead" }], () => null);
  assert.equal(fresh.title, "Workspace lead", "already-migrated agents are left alone");
});

test("an agent saved as Orbit takes the app's new name, and custom text stays", () => {
  const role = PRIMARY_AGENT_DEFAULTS.role.replaceAll("Outpost", "Orbit");
  const saved = { id: PRIMARY_AGENT_ID, name: "Orbit", role, workspaceRole: PRIMARY_AGENT_ROLE, primaryAgentVersion: PRIMARY_AGENT_VERSION };
  const [renamed] = ensurePrimaryAgent([saved], () => null);
  assert.equal(renamed.name, "Outpost");
  assert.equal(renamed.role, PRIMARY_AGENT_DEFAULTS.role);
  const [custom] = ensurePrimaryAgent([{ ...saved, name: "Mission Control", role: "Look after Orbit." }], () => null);
  assert.equal(custom.name, "Mission Control");
  assert.equal(custom.role, "Look after Orbit.");
  const [, folder] = ensurePrimaryAgent([saved, { id: "codebase-1", kind: "codebase", name: "Orbit" }], () => null);
  assert.equal(folder.name, "Orbit", "a folder named Orbit keeps its name");
});

test("a legacy reserved id without a role marker is still adopted as the primary agent", () => {
  const teammates = ensurePrimaryAgent([{ id: "orbit-orchestrator", name: "Lead" }], () => null);
  assert.equal(teammates.length, 1);
  assert.equal(teammates[0].workspaceRole, PRIMARY_AGENT_ROLE);
});

test("stripping the primary role removes both current and legacy markers", () => {
  const stripped = withoutPrimaryAgentRole({ id: "x", workspaceRole: "primary", primaryAgentVersion: 1, orchestratorVersion: 1, name: "X" });
  assert.deepEqual(stripped, { id: "x", name: "X" });
});

test("extra work teammates and group chats are dropped", () => {
  const primary = { id: PRIMARY_AGENT_ID, name: "Outpost", workspaceRole: PRIMARY_AGENT_ROLE };
  const helper = { id: "helper", name: "Scout" };
  const group = { id: "group-1", kind: "group", participantIds: [PRIMARY_AGENT_ID, "helper"] };
  const codebase = { id: "code-1", kind: "codebase", workspace: "/tmp/app" };

  const kept = dropExtraWorkTeammates([helper, primary, group, codebase]);
  assert.deepEqual(kept.map((item) => item.id), [PRIMARY_AGENT_ID, "code-1"]);
  assert.deepEqual(dropExtraWorkTeammates([helper, codebase]).map((item) => item.id), ["helper", "code-1"]);
});
