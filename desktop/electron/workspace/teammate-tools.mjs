import { AI_PROVIDERS, migrateProviderId } from "../ai/provider-registry.mjs";
import { MODEL_EFFORTS } from "../../src/modeModels.js";
import { describeMarkup } from "../../src/markup/markupModel.js";
import { CANVAS_SHAPES } from "../canvases/canvas-data.mjs";
import { normalizeRequestMcp, normalizeUpdateMcp } from "../plugins/custom-mcp.mjs";
import { normalizeAllowedMcpIds } from "../plugins/mcp-access.mjs";
import { normalizeAllowedSkillIds } from "../plugins/skill-access.mjs";
import {
  CANVAS_KINDS,
  filterCanvasRecords,
  findWorkspaceCanvas,
  normalizePresentCanvas,
  normalizeWorkspaceCanvasRecord,
  summarizeWorkspaceCanvas,
  upsertWorkspaceCanvas,
} from "../../src/canvas.js";
import { SLACK_TRIGGER_EVENTS, createRoutineFromToolArgs, normalizeProjectLink, normalizeRoutine, publicRoutineRecord, routineChangesFromToolArgs, routineProject, sameProject, updateRoutine } from "../../src/routineSchedule.js";
import { slackTriggerSnapshot } from "../../src/routineTriggers.js";
import { normalizeSectionId, normalizeSections, resolveTeammateSection } from "../../src/sidebarSections.js";
import { loadSkillFromLibrary } from "./skill-library.mjs";
import { normalizeSkillEdits, normalizeSkillEvidence } from "../learning/skill-edit-rules.mjs";
import { createSkillFeedbackReview, SKILL_FEEDBACK_TOOL } from "../learning/skill-feedback.mjs";
import { isPrimaryAgent } from "../../src/primaryAgent.js";
import { changeCodebaseFolder, codebaseFolderConflict, codebaseFolderConflictMessage, normalizeFolderPath } from "../../src/codebaseFolder.js";
import { FOLDER_COLORS, GROUP_NAME_LIMIT, applyGroupChanges, findFolderGroup, normalizeFolderColor, normalizeGroupName } from "../../src/folderOrganization.js";
import { EFFECT } from "../../src/toolPolicyTable.js";

/** Shared by the in-process tool and the stdio MCP bridge so the two never drift. */
export const PRESENT_CANVAS_DESCRIPTION = "Author and present a durable local Outpost Canvas. Load the canvas skill first. Plan before code: name the question the reader needs answered and pick its shape (report, decision, plan, map, tool, queue, brief), then pass both. Pass numbers as datasets (named arrays of row objects) and read them in the canvas with useDataset(\"name\"); compute totals, ratios, and period changes with summarize, groupRows, and comparePeriods instead of copying or calculating numbers by hand. Pass one complete TypeScript React module in canvas_source. It must default-export a component, import only from orbit/canvas, and use no fetch, network, browser storage, relative imports, npm packages, or Node APIs. Outpost typechecks, compiles, and renders the canvas at the canvas pane width before saving: errors reject the call, and a saved canvas comes back with warnings and screenshots. Check the screenshots against the question: the first screen answers it, each chart answers one question you can name, and the reader has something to act on. Fix every warning and present again with the same id. Use list_canvases and get_canvas before rewriting an existing canvas, then pass the same id to replace it. Do not use this for short answers, code fixes, drafts, or a dashboard that belongs in another product.";

/**
 * Board edits the user made in a canvas. The SDK keeps each Board's edits in
 * canvas state under `board:<id>` together with a plain-language change list,
 * so the agent reads what changed without diffing coordinates.
 */
export function boardEditsFromState(state = {}) {
  return Object.entries(state && typeof state === "object" ? state : {})
    .filter(([key, value]) => key.startsWith("board:") && Array.isArray(value?.changes) && value.changes.length)
    .map(([key, value]) => ({
      board: key.slice("board:".length),
      ...(value.title ? { title: String(value.title).slice(0, 120) } : {}),
      changes: value.changes.slice(0, 40).map((change) => String(change).slice(0, 300)),
    }));
}

export const TEAMMATE_SHAPE_IDS = ["round", "egg", "square", "pill", "triangle", "hex", "cloud", "drop"];

function randomCanvasId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
export const TEAMMATE_INK_COLOR = "#111210";
export const TEAMMATE_COLORS = [TEAMMATE_INK_COLOR, "#f3eee6", "#d4b896", "#f0a8b0", "#f5b89a", "#f3d89a", "#a8d4b8", "#9ed4cc", "#a8c8e8", "#c4b0e0", "#e8a8c8", "#d4d4d0"];
export const TEAMMATE_DEFAULT_COLORS = ["#f4c7a8", "#9ed9c8", "#c9b8e8", "#b5d0f5", "#f2b8a4", "#e8b4c8"];
export const TEAMMATE_FALLBACK_COLOR = TEAMMATE_DEFAULT_COLORS[0];
export const TEAMMATE_PROVIDER_IDS = AI_PROVIDERS.map((provider) => provider.value);
export const TEAMMATE_SETTING_KEYS = ["name", "title", "role", "color", "shape", "notifications", "model", "providerId", "skillsEnabled", "allowedSkillIds", "mcpEnabled", "allowedMcpIds", "sectionId"];

const object = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const string = { type: "string" };
const REASONING_EFFORTS = MODEL_EFFORTS.map(({ value }) => value);
const canvasBlockProperties = {
  markdown: { ...string, maxLength: 16000, description: "Host-rendered markdown for prose, lists, callouts, and small tables. Use headings and blockquotes. Do not put large numeric tables or charts here." },
  stats: {
    type: "array",
    items: object({
      label: { ...string, minLength: 1, maxLength: 80 },
      value: { ...string, minLength: 1, maxLength: 80 },
      detail: { ...string, maxLength: 240 },
    }, ["label", "value"]),
    description: "Headline numbers.",
  },
  columns: { type: "array", items: { ...string, minLength: 1 }, description: "Table column labels." },
  rows: { type: "array", items: { type: "array", items: string }, description: "Table body cells aligned to columns." },
  column_align: { type: "array", items: { type: "string", enum: ["left", "center", "right"] }, description: "Alignment per table column." },
  column_types: { type: "array", items: { type: "string", enum: ["text", "number", "bar"] }, description: "number right-aligns and sorts numerically. bar draws a meter." },
  row_tones: { type: "array", items: { type: "string", enum: ["info", "success", "warning", "danger", "neutral"] }, description: "Optional tone marker on each table row." },
  striped: { type: "boolean", description: "Alternate table row fill." },
  chart_type: { type: "string", enum: ["bar", "line", "pie"], description: "Defaults to bar for short series, line for longer, pie when slices are set." },
  categories: { type: "array", items: { ...string, minLength: 1 }, description: "Shared x-axis labels for bar and line charts." },
  series: {
    type: "array",
    items: object({
      name: { ...string, minLength: 1, maxLength: 80 },
      data: { type: "array", items: { type: "number" }, description: "Values aligned to categories." },
      points: {
        type: "array",
        items: object({
          x: { ...string, minLength: 1, maxLength: 80 },
          y: { type: "number" },
        }, ["x", "y"]),
      },
      tone: { type: "string", enum: ["info", "success", "warning", "danger", "neutral"] },
    }, ["name"]),
    description: "Named chart series. Prefer data[] aligned to categories, or points[].",
  },
  slices: {
    type: "array",
    items: object({
      label: { ...string, minLength: 1, maxLength: 80 },
      value: { type: "number" },
      tone: { type: "string", enum: ["info", "success", "warning", "danger", "neutral"] },
    }, ["label", "value"]),
    description: "Pie slices. Use instead of series for share comparisons.",
  },
  stacked: { type: "boolean" },
  horizontal: { type: "boolean" },
  normalized: { type: "boolean", description: "100% stacked bars." },
  fill: { type: "boolean", description: "Fill under line series." },
  donut: { type: "boolean" },
  x_label: { ...string, maxLength: 80, description: "Category axis label." },
  y_label: { ...string, maxLength: 80, description: "Value axis label with units, such as Latency (ms)." },
  value_prefix: { ...string, maxLength: 8 },
  value_suffix: { ...string, maxLength: 12, description: "Units such as ms or %." },
  begin_at_zero: { type: "boolean", description: "Defaults to true. Set false to zoom a tight range." },
  y_min: { type: "number" },
  y_max: { type: "number" },
  show_values: { type: "boolean" },
  reference_lines: {
    type: "array",
    items: object({
      value: { type: "number" },
      label: { ...string, maxLength: 80 },
      tone: { type: "string", enum: ["info", "success", "warning", "danger", "neutral"] },
    }, ["value"]),
    description: "Target, SLO, or budget markers.",
  },
  findings: {
    type: "array",
    items: object({
      title: { ...string, minLength: 1, maxLength: 120 },
      detail: { ...string, maxLength: 400 },
      tone: { type: "string", enum: ["info", "warning", "danger"] },
    }, ["title"]),
    description: "Grouped review notes.",
  },
};

function tool(name, description, parameters) {
  return { type: "function", name, description, parameters };
}

/** A workspace tool that changes something outside Outpost, so the permission policy treats it like other external actions. */
function externalTool(name, description, parameters) {
  return { ...tool(name, description, parameters), policy: { effect: EFFECT.External } };
}

/** A workspace tool that removes something for good, so the permission policy treats it like other destructive actions. */
function destructiveTool(name, description, parameters) {
  return { ...tool(name, description, parameters), policy: { effect: EFFECT.Destructive } };
}

const SHARED_WORKSPACE_PROCEDURE_REQUEST = /\b(?:(?:shared|workspace|organization|company|team|our)\s+(?:sop|skill|procedure|process|policy|playbook|workflow)|(?:update|revise|change|correct|add\s+.+?\s+to)\s+(?:(?:our|the|shared|workspace|organization|company|team)\s+)*(?:sop|procedure|process|policy|playbook|workflow))\b/i;
const DURABLE_LEARNING_REQUEST = /\b(?:remember this|remember that|from now on|learn from this)\b/i;
const EXPLICIT_LOCAL_KNOWLEDGE_REQUEST = /(?:\b(?:local|personal)\s+(?:skill|plugin)\b|~\/\.(?:outpost|orbit)\/(?:skills|plugins)\b)/i;

export function isSharedWorkspaceProcedureRequest(prompt = "") {
  const request = String(prompt || "");
  return SHARED_WORKSPACE_PROCEDURE_REQUEST.test(request)
    || (DURABLE_LEARNING_REQUEST.test(request) && !EXPLICIT_LOCAL_KNOWLEDGE_REQUEST.test(request));
}

export const SHARED_PROCEDURE_TOOL_INSTRUCTIONS = "When the user asks to update an existing skill, save the requested change with edit_skill mode=apply, including preferences and corrections. Read its current instructions first and change only the text the request covers. The user's request authorizes this save; do not defer it to review or only describe the change. Claim success only after the tool confirms the save. Inferred durable lessons require review_skill_feedback before edit_skill mode=propose in the same thread. A no_update result stops fallback review. New shared procedures go through Outpost's review proposals. Use create_plugin only for local product or tool operating knowledge, never to bypass shared-procedure review.";

export const WORKSPACE_TOOL_INSTRUCTIONS = "You can manage this Outpost workspace with list_teammates, create_teammate, update_teammate, delete_teammate, list_routines, create_routine, update_routine, delete_routine, create_skill, review_skill_feedback, edit_skill, delete_skill, create_plugin, request_mcp, update_mcp, list_canvases, get_canvas, present_canvas, add_canvas_to_project, delete_canvas, load_skill, and ask_user. Call load_skill with a listed skill name when its full instructions are not already in your context. Most of these tools change workspace config only; they do not send chat messages. present_canvas shows a preview in chat. Show more reveals longer canvases inline. The sidebar button opens the full canvas in the side panel. list_canvases lists existing cards; get_canvas returns the full payload so you can refresh one with present_canvas and the same id. add_canvas_to_project files a canvas under a Project. Canvases stay on this Mac; Outpost has no public links. When the user asks to delete or remove a canvas or report, call delete_canvas; it also archives the Project Documents that point at it, so do not hand that off or delete those Documents separately. If the user @mentioned another teammate, Outpost already delivered that private handoff — acknowledge it in this chat and do not refuse or call teammate tools for it. Use the teammate tools to add teammates or change a teammate's name, title, description, color, shape, model, skill access, MCP access, or sidebar section. You can configure any teammate's Skills and MCP allowlists, not only your own: call list_teammates to see each teammate's access plus the workspace skill, MCP, and model catalogs, then update_teammate with teammate_id or teammate_name and skills_enabled, allowed_skills, mcp_enabled, or allowed_mcps. list_teammates.models is the full connected catalog you can assign — not the models already on teammates. When asked which models are available, list that catalog. Do not say you only see assigned models, and do not send the user to a dropdown. Pick a model id from that list when assigning a model. Do not ask the user for model ids. Set section to an existing group name, a new group name to create it, or Unassigned to remove them from a group. delete_teammate only requests deletion; Outpost asks the user to confirm in this chat, and the teammate is not removed until they approve. Several delete_teammate calls in one turn become a single confirmation. Prefer requesting deletion of other teammates. You may request to delete yourself, but the user must still confirm. Never assume a teammate was deleted from the tool result alone. Use list_routines to find existing routines, create_routine for new recurring work, update_routine to edit an existing routine by its listed routine_id or move it to another Project or folder, and delete_routine to delete one when the user asks. For edits, send only changed fields; omitted fields preserve the schedule, enablement, Project, folder, and run history. Deleting cannot be undone; to stop a routine for now, set enabled=false instead. Never create a duplicate or use workspace database tools to edit a teammate routine. A routine needs a name and an instruction or it will not run. Set when to every hour, every day, weekdays, every week, every month, interval, advanced (with cron), or custom. Defaults to the running teammate; pass teammate_id or teammate_name to assign the routine to someone else. Use create_skill to save reusable product or tool operating knowledge in the connected Outpost workspace. A skill needs a lowercase hyphenated name, a third-person description that says what it does and when to use it, and the full instructions. Do not only draft the skill in chat. When asked to update a skill, read its current instructions, then call edit_skill with mode=apply and small edits that copy old_text exactly. This includes requested formatting preferences and corrections. Leave unrelated content untouched. Do not defer an explicit skill update to the learning reviewer. Use create_skill with replace=true only for a full rewrite. Report success only after the save succeeds; Outpost shows a saved-skill notice in chat. Only set always_apply when the skill must load on every run. Use delete_skill to request archival of a user-authored Outpost workspace skill. Outpost archives it only after the user confirms in chat. Never use delete_skill for bundled, system, plugin, or .agents skills, and never claim the skill was archived before approval. Use create_plugin to save an Agent Plugins 1.0 package into ~/.outpost/plugins with plugin.json and one or more skills. Do not add MCP servers or secrets to a created plugin — use request_mcp for connectors. Do not send the user to Plugins to add a skill you can write. After creating, teammates that allow every skill get it automatically; teammates with an explicit allowlist need update_teammate with allowed_skills. When the user wants to connect a service, publish somewhere, or use an external app, call request_mcp instead of explaining APIs, MCP, or sending them to settings. Outpost shows an in-chat card to add the connector, including ones that are not installed yet. For a remote MCP pass url. For a local stdio MCP pass type=stdio, command, and args — do not ask the user for a URL. If the connector uses OAuth or sign-in, set needs_oauth — Outpost walks the user through browser sign-in in this chat. Do not use ask_user to collect tokens, codes, or passwords, and do not send them to Plugins or Settings. list_teammates.mcp_servers includes each chat-added connector's current URL or local command, editable=true, and needs_oauth / authorized when sign-in is required. To change a remote URL, call update_mcp with the full http(s) URL — rewrite the catalog URL yourself, do not ask the user for a path, and do not use ask_user to collect the URL. Plugin-folder and Composio connectors are not editable. Follow the search instructions in this prompt for when to search versus answer from context. Do not request a web search connector when live web search is already built in. If you know the server URL, local command, or that an API key is required, include those. For a local stdio MCP pass type=stdio with command and args instead of a URL. Do not assume the connector was added or updated until the user approves. Use present_canvas when a report, decision, plan, map, tool, approval queue, or brief is the deliverable. Call load_skill with canvas first: name the question the canvas answers, pick its shape, and follow that shape's example. Pass numbers as datasets and read them with useDataset; compute totals and changes with the SDK instead of typing them. Do not write a markdown memo. Do not emit the old JSON sections/stats/chart protocol. Pass question, shape, datasets, one complete canvas_source TSX module, a title, and a stable id; call again with that same id to replace the card. Do not dump large tables or chart numbers in chat. Do not use present_canvas for short answers, code, drafts, or work that belongs on the computer. Use ask_user only when a missing preference, scope, or routing decision would change the work. Provide 2-4 short options and stop; Outpost shows the question in this chat and waits. Do not use ask_user to narrate progress, confirm an obvious next step, or ask more than one question at a time. Do not assume an answer until the user chooses.";

export const HANDOFF_TOOL_INSTRUCTIONS = "You can delegate work directly. Use handoff_to_teammate to give one teammate a self-contained brief; Outpost returns the result in a hidden follow-up. Call list_teammates if you need ids. Do not ask the user to type an @ mention, do not poll for status, and do not claim delegation is unavailable after a handoff is queued. If the user already @mentioned a teammate for the same brief, Outpost already delivered it; do not duplicate that handoff.";

export const SINGLE_AGENT_INSTRUCTIONS = "You are this workspace's one agent. create_teammate, update_teammate, delete_teammate, and handoff_to_teammate are unavailable. Do the work yourself: read the bound Todo or Project, complete it, and write the result and status back. Do not offer to create teammates, delegate, or hand off.";

export const TEAMWORK_TOOL_NAMES = new Set(["create_teammate", "handoff_to_teammate"]);

export const SINGLE_AGENT_HIDDEN_TOOLS = new Set([
  ...TEAMWORK_TOOL_NAMES,
  "update_teammate",
  "delete_teammate",
]);

/**
 * How to use ask_user. A turn that ends waiting on the user must be an ask_user question: the
 * sidebar marks a thread as waiting only for a pending ask_user, never for a question in text.
 */
export const ASK_USER_INSTRUCTIONS = "Call ask_user (2-4 short options, then stop) when a missing preference, scope, or routing decision would change the work, and whenever you end a turn waiting on the user: Outpost shows a thread as waiting only for ask_user, never for a question in text. For a step only the user can do (sign in, passkey, code, captcha), name the site, with the finished state first (\"Signed in\") and \"Stop here\" second. Before a step that cannot be undone (send, post, pay, deploy, delete) that the user did not ask for outright, get it ready and ask once with its exact cost or target, the action first and \"Not now\" second. Never use ask_user to narrate progress or confirm an obvious next step, and do not assume an answer.";

export const SINGLE_AGENT_TOOL_INSTRUCTIONS = [
  "You can manage this local Outpost workspace with list_teammates, list_routines, create_routine, update_routine, delete_routine, create_skill, review_skill_feedback, edit_skill, delete_skill, create_plugin, request_mcp, update_mcp, list_canvases, get_canvas, present_canvas, add_canvas_to_project, delete_canvas, start_thread, update_codebase, organize_folders, load_skill, and ask_user. Most of these tools change workspace config only; they do not send chat messages.",
  "Every thread has the same tools, so do the work in this thread, including Todos, schedules, skills, and memory. When the user asks for a new or separate thread, call start_thread with a self-contained instruction: pass codebase (a name from list_teammates.codebases) to start it in that folder, or leave it out for an Agent thread with no folder. Pass requested model, provider and reasoning_effort as tool arguments. The new thread runs on its own. Tell the user where it started. For recurring work in a folder, create the routine with codebase set, so each run happens there directly. In a folder thread, create_routine already defaults to that folder. When the user renamed or moved a folder on disk and asks Outpost to follow it, call update_codebase with the entry and the new folder; it keeps the entry's threads, routines and Project link.",
  "Skills carry the detailed operating knowledge. Before scheduling one-time or recurring work, call load_skill with outpost-routines. Attached MCP servers are listed under MCP servers in this prompt: call their tools directly. Before connecting a service or external app, or when a needed server is unavailable or not attached, call load_skill with outpost-connectors. Before saving, revising, or archiving a skill or plugin, call load_skill with outpost-skill-authoring. Before shipping a report or findings as a canvas, call load_skill with canvas and then present-canvas. A small inline canvas block in a reply needs neither. Load a skill once per run; if it is already in your context, do not load it again.",
  "list_teammates is the workspace catalog for models, skills, and MCP servers — not a roster of other agents.",
  "present_canvas shows a preview in chat; list_canvases lists existing cards and get_canvas returns one in full so you can refresh it with the same id. Use present_canvas when a review, report, table, chart, or findings are the deliverable. Do not dump large tables or chart numbers in chat, and do not use it for short answers, code, drafts, or work that belongs on the computer.",
  "add_canvas_to_project files a local canvas under a Project as a related Document. When the user asks to delete or remove a canvas or report, call delete_canvas.",
  ASK_USER_INSTRUCTIONS,
].join(" ");

export function singleAgentToolInstructions() {
  return SINGLE_AGENT_TOOL_INSTRUCTIONS;
}

const TRIGGER_VERIFICATIONS = ["orbit", "github", "slack", "stripe", "nightwatch", "url"];

/** `webhook`, `form`, or `slack` when create_routine should start on an event instead of a schedule. */
function routineTriggerSource(when) {
  const value = String(when || "").trim().toLowerCase();
  if (["webhook", "on webhook", "when a webhook is called"].includes(value)) return "webhook";
  if (["form", "form submission", "on form submission", "when a form is submitted"].includes(value)) return "form";
  if (["slack", "slack message", "on slack message", "when a slack message arrives"].includes(value)) return "slack";
  return "";
}

/**
 * The Slack workspace for a new Slack routine: the one named, or the only
 * connected one. Laravel matches the name, domain, team ID, or connection id.
 */
async function slackWorkspaceForRoutine(routineTriggers, requested) {
  const named = String(requested || "").trim();
  if (named) return named;
  const { slack_workspaces: workspaces = [] } = await routineTriggers({ action: "list" });
  const connected = workspaces.filter((workspace) => workspace.status === "connected");
  if (!connected.length) throw new Error("No Slack workspace is connected. Ask the user to connect Slack from the Slack page in Plugins first.");
  if (connected.length > 1) throw new Error(`Several Slack workspaces are connected: ${connected.map((workspace) => workspace.workspace).join(", ")}. Pass slack_workspace with one of them.`);
  return connected[0].id;
}

export const OUTPOST_TEAMMATE_TOOLS = [
  tool("list_teammates", "List this workspace agent's configuration plus the connected model, skill, and MCP catalogs. models[] is the full connected catalog, not current assignments. When asked which models are available, list models[].", object({})),
  tool("handoff_to_teammate", "Delegate a one-off work brief to another Outpost teammate. Outpost starts their run, tracks it, and automatically returns the completed result to you in a hidden follow-up. Call list_teammates first if you need the target id. Do not ask the user to mention the teammate and do not poll for status.", object({
    teammate_id: string,
    teammate_name: string,
    brief: { ...string, minLength: 1, maxLength: 8000, description: "Self-contained task and context the teammate needs to return finished work." },
  }, ["brief"])),
  tool("create_teammate", "Create a new Outpost teammate and add them to the workspace sidebar. Choose a distinct name, a short description of what they own, and optionally a model id from list_teammates.models.", object({
    name: { ...string, minLength: 1, maxLength: 80 },
    role: { ...string, minLength: 1, maxLength: 2000, description: "What this teammate owns or how they should work." },
    title: { ...string, maxLength: 80 },
    color: { ...string, description: `Avatar color as #RRGGBB. Preferred palette: ${TEAMMATE_COLORS.join(", ")}.` },
    shape: { type: "string", enum: TEAMMATE_SHAPE_IDS },
    notifications: { type: "boolean" },
    model: { ...string, description: "Model id from list_teammates.models. Leave empty to inherit the app default." },
    provider: { type: "string", enum: TEAMMATE_PROVIDER_IDS, description: "Provider for the selected model. Required only when the model id exists on more than one provider." },
    skills_enabled: { type: "boolean", description: "Whether this teammate may use Outpost skills." },
    allowed_skills: { type: "array", items: string, description: "Skill ids this teammate may use. Omit to allow every discovered skill. An empty list allows none." },
    mcp_enabled: { type: "boolean", description: "Whether this teammate may use connected MCP servers." },
    allowed_mcps: { type: "array", items: string, description: "MCP server ids this teammate may use. Omit to allow every discovered server. An empty list allows none." },
    section: { ...string, description: "Sidebar group name or id. Use an existing section, a new name to create one, or Unassigned to leave them ungrouped." },
  }, ["name", "role"])),
  tool("update_teammate", "Change an existing teammate's name, title, description, color, shape, model, skill access, MCP access, or sidebar section — including another teammate. Identify them with teammate_id or teammate_name.", object({
    teammate_id: string,
    teammate_name: string,
    name: { ...string, minLength: 1, maxLength: 80 },
    title: { ...string, maxLength: 80 },
    role: { ...string, minLength: 1, maxLength: 2000 },
    color: { ...string, description: "Avatar color as #RRGGBB." },
    shape: { type: "string", enum: TEAMMATE_SHAPE_IDS },
    notifications: { type: "boolean" },
    model: { ...string, description: "Model id from list_teammates.models, or an empty string to inherit the app default." },
    provider: { type: "string", enum: TEAMMATE_PROVIDER_IDS },
    skills_enabled: { type: "boolean", description: "Whether this teammate may use Outpost skills." },
    allowed_skills: { type: "array", items: string, description: "Skill ids this teammate may use. An empty list allows none. Omit to leave the current list unchanged." },
    mcp_enabled: { type: "boolean", description: "Whether this teammate may use connected MCP servers." },
    allowed_mcps: { type: "array", items: string, description: "MCP server ids this teammate may use. An empty list allows none. Omit to leave the current list unchanged." },
    section: { ...string, description: "Sidebar group name or id. Use an existing section, a new name to create one, or Unassigned to leave them ungrouped." },
  })),
  tool("delete_teammate", "Request deletion of a teammate. This does not delete them. Outpost will ask the user to confirm in this chat first. Identify them with teammate_id or teammate_name. The built-in primary agent cannot be deleted, even if renamed. Prefer other teammates; self-delete is allowed only after that same confirmation.", object({
    teammate_id: string,
    teammate_name: string,
  })),
  tool("project_data", "Project-owned databases. Use list then schema for generated keys. Create with body {name,plural_name,properties:[{name,type,required,identity,normalization}]}. Query with filters, search, cursor. Insert with title and data. Patch only changed data keys and revision. Bound schedules omit project.", object({
    action: { type: "string", enum: ["list","schema","create","query","show","insert","patch"] }, project: string, database: string, row: string, body: { type: "object", additionalProperties: true },
  }, ["action"])),
  tool("routine_data_read", "Read the running schedule's settings, bindings and checkpoint. In chat use routine_id for its profile.", object({ routine_id: string })),
  tool("routine_checkpoint_save", "Save this schedule's progress only after all writes succeeded. Use the revision from routine_data_read.", object({
    revision: { type: "integer" }, state: {type:"object", additionalProperties:true}, summary: string,
  }, ["revision","state","summary"])),
  tool("list_routines", "List scheduled routines in this Outpost workspace, including codebase schedules. Optionally filter with teammate_id, teammate_name, or codebase. Each routine shows where it runs, its Project, its category, and whether it may commit and push.", object({
    teammate_id: string,
    teammate_name: string,
    codebase: { ...string, description: "Only list schedules that run in this codebase (name, id, or folder)." },
  })),
  tool("create_routine", "Create a routine that runs once at a date and time, on a recurring schedule, or when a webhook is called, a form is submitted, or a Slack message arrives. In a folder thread it runs in that folder; otherwise it runs on the agent with no folder. Pass codebase to run it in another folder, for work in that repository. Pass project to file a routine with no folder under a Project. The routine will not fire without an instruction.", object({
    data_profile: { type: "object", additionalProperties: true, description: "Optional tracking configuration. Include revision (0 for new), settings, setting_definitions [{key,label,type,default}] and bindings [{database_id,access: read or edit}]. Read routine_data_read before editing." },
    name: { ...string, minLength: 1, maxLength: 80 },
    instruction: { ...string, minLength: 1, maxLength: 4000, description: "What the teammate should do when this routine runs." },
    when: { ...string, description: "Once with run_at for a one-time task, or every hour, every day, weekdays, every week, every month, interval, advanced, or custom. Use webhook for a webhook call, form for a form submission, or slack for a Slack message. Defaults to every day." },
    run_at: { ...string, description: "Once only: future ISO date and time with timezone, such as 2027-01-15T09:00:00-05:00. Runs once, then completes. If Outpost is closed it runs when reopened." },
    verification: { type: "string", enum: TRIGGER_VERIFICATIONS, description: "Webhook routines only: how calls prove where they came from. orbit (Outpost HMAC signature, the default), github, slack, stripe, or nightwatch use that sender's signing scheme; url relies on the private URL alone, for senders that cannot sign." },
    events: { type: "array", items: string, description: "Webhook routines only: run only for these event names, such as issue.opened. Omit to run for every event." },
    form: { ...string, description: "Form routines only: the form's title or id." },
    slack_event: { type: "string", enum: SLACK_TRIGGER_EVENTS, description: "Slack routines only: mention (someone @mentions the user, the default), direct_message (someone DMs the user), or channel_message (someone posts in slack_channels). The user's own messages never start a run." },
    slack_channels: { type: "array", items: string, description: "Slack routines with slack_event channel_message: channel names such as #billing, or channel IDs. The user must belong to each channel." },
    slack_workspace: { ...string, description: "Slack routines only: the connected workspace name. Required when more than one Slack workspace is connected." },
    keywords: { type: "array", items: string, description: "Slack routines only: run only when the message contains one of these words. Omit to run for every matching message." },
    time: { ...string, description: "Clock time such as 09:00. Used by daily, weekdays, weekly, monthly, and custom." },
    minute: { type: "integer", description: "Minute past the hour for hourly routines (0, 15, 30, or 45)." },
    weekday: { ...string, description: "Day of week for weekly routines. Sunday is 0." },
    month_day: { type: "integer", minimum: 1, maximum: 31 },
    interval_value: { type: "integer", minimum: 1 },
    interval_unit: { type: "string", enum: ["minutes", "hours"] },
    weekdays: { type: "array", items: { type: "integer", minimum: 0, maximum: 6 }, description: "Days for a custom schedule. Sunday is 0." },
    cron: { ...string, description: "5-field cron for an advanced schedule." },
    enabled: { type: "boolean", description: "Defaults to true." },
    codebase: { ...string, description: "Run in this folder (name, id, or path from list_teammates.codebases), with it as the working folder. A folder linked to a Project files its runs under that Project. Defaults to the current thread's folder." },
    project: { ...string, description: "Project name or id for a routine with no folder. Ignored when the routine runs in a folder." },
    category: { ...string, maxLength: 40, description: "Optional category that groups this routine with similar ones on the Schedules page, such as Marketing research or Reporting. Reuse a category from list_routines when one fits." },
    allow_git_writes: { type: "boolean", description: "Codebase routines only: commit and push to the current branch after each run. Force pushes, history rewrites, and branch changes stay blocked. Defaults to false; set it only when the user asked for it." },
    teammate_id: string,
    teammate_name: { ...string, description: "Owner of the routine. Defaults to the running teammate." },
  }, ["name", "instruction"])),
  tool("update_routine", "Update an existing routine by routine_id from list_routines. Send only changed fields. Omitted fields stay unchanged, and no duplicate is created. Pass codebase to move it into a folder, codebase as an empty string to move it out of its folder to the agent, and project to file an agent routine under a Project or an empty string to clear it. A move keeps the routine's id, history and category. Optional teammate fields restrict the lookup to that owner.", object({
    data_profile: { type: "object", additionalProperties: true, description: "Optional tracking configuration. Include revision (0 for new), settings, setting_definitions [{key,label,type,default}] and bindings [{database_id,access: read or edit}]. Read routine_data_read before editing." },
    routine_id: { ...string, minLength: 1, description: "Existing routine id from list_routines." },
    name: { ...string, minLength: 1, maxLength: 80 },
    instruction: { ...string, minLength: 1, maxLength: 4000, description: "What the teammate should do when this routine runs." },
    when: { ...string, description: "Once with run_at, or every hour, every day, weekdays, every week, every month, interval, advanced, or custom. Omit to keep the current schedule kind." },
    run_at: { ...string, description: "New future ISO date and time with timezone for a one-time schedule. Explicitly reschedules a completed one-time task." },
    time: { ...string, description: "Clock time such as 09:00. Used by daily, weekdays, weekly, monthly, and custom." },
    minute: { type: "integer", description: "Minute past the hour for hourly routines (0, 15, 30, or 45)." },
    weekday: { ...string, description: "Day of week for weekly routines. Sunday is 0." },
    month_day: { type: "integer", minimum: 1, maximum: 31 },
    interval_value: { type: "integer", minimum: 1 },
    interval_unit: { type: "string", enum: ["minutes", "hours"] },
    weekdays: { type: "array", items: { type: "integer", minimum: 0, maximum: 6 }, description: "Days for a custom schedule. Sunday is 0." },
    cron: { ...string, description: "5-field cron for an advanced schedule." },
    enabled: { type: "boolean", description: "Set false to pause or true to enable. Omit to keep current enablement." },
    category: { type: "string", maxLength: 40, description: "Category that groups this routine on the Schedules page. Send an empty string to clear it." },
    allow_git_writes: { type: "boolean", description: "Codebase routines only: whether runs commit and push to the current branch. Set only when the user asked." },
    codebase: { type: "string", description: "Move the routine to run in this folder (name, id, or path from list_teammates.codebases); it then belongs to that folder's Project. Send an empty string to move a folder routine to the agent with no folder. Omit to keep where it runs." },
    project: { type: "string", description: "Project name or id to file an agent routine under, or an empty string to clear its Project. A folder routine takes its folder's Project, so pair this with codebase set to an empty string to move it out of the folder. Omit to keep the current Project." },
    teammate_id: string,
    teammate_name: { ...string, description: "Optional owner filter; does not reassign the routine." },
  }, ["routine_id"])),
  destructiveTool("delete_routine", "Delete a routine by routine_id from list_routines, together with its schedule or its webhook, form, or Slack trigger. Deleting cannot be undone: the routine, its run history and any trigger URL are gone. Use it only when the user asked to delete or remove a routine; to stop one for now, call update_routine with enabled=false. Optional teammate fields restrict the lookup to that owner.", object({
    routine_id: { ...string, minLength: 1, description: "Existing routine id from list_routines." },
    teammate_id: string,
    teammate_name: { ...string, description: "Optional owner filter." },
  }, ["routine_id"])),
  SKILL_FEEDBACK_TOOL,
  tool("edit_skill", "Change part of an existing skill with targeted edits, in this thread. mode=propose requires an eligible review_skill_feedback result for this exact skill and evidence before drafting edits. It stages the change for the user to approve. mode=apply saves immediately; use it only when the user explicitly asked to change the skill. Works for Outpost workspace skills and skills in the user's own plugins under ~/.outpost/plugins; bundled and external skills are read-only. Read the skill first and copy old_text exactly.", object({
    name: { ...string, minLength: 1, maxLength: 120, description: "The exact skill name from the available skills list." },
    mode: { type: "string", enum: ["propose", "apply"], description: "propose for an inferred lesson or preference the user should approve; apply only for an explicit request to change this skill." },
    edits: {
      type: "array",
      minItems: 1,
      maxItems: 20,
      items: object({
        old_text: { ...string, minLength: 1, description: "Exact text from the current SKILL.md, including line breaks, matching one place." },
        new_text: { ...string, description: "Replacement text. Empty string removes old_text." },
      }, ["old_text", "new_text"]),
      description: "Small replacements applied in order. Keep unrelated instructions untouched.",
    },
    summary: { ...string, minLength: 1, maxLength: 160, description: "One line naming the change, shown to the user." },
    rationale: { ...string, maxLength: 2000, description: "Why the skill should change. Required for propose." },
    evidence: {
      type: "array",
      maxItems: 8,
      items: object({
        type: { type: "string", enum: ["correction", "preference", "outcome"] },
        excerpt: { ...string, minLength: 1, maxLength: 1000, description: "An exact quote from this conversation, usually the user's words." },
      }, ["type", "excerpt"]),
      description: "Quotes from this conversation that justify the change. Required for propose.",
    },
  }, ["name", "mode", "edits", "summary"])),
  tool("create_skill", "Save a new Outpost workspace skill, or rewrite one in full with replace=true. To change part of an existing skill, use edit_skill instead. New shared procedures and inferred lessons go through review.", object({
    name: { ...string, minLength: 1, maxLength: 64, description: "Lowercase hyphenated skill name, such as invoice-followup." },
    description: { ...string, minLength: 1, maxLength: 1024, description: "Third-person summary of what the skill does and when to use it." },
    instructions: { ...string, minLength: 1, maxLength: 32000, description: "Full SKILL.md body after the frontmatter." },
    always_apply: { type: "boolean", description: "True only when this skill must load on every run." },
    replace: { type: "boolean", description: "Rewrite an existing skill with this name. Defaults to false." },
  }, ["name", "description", "instructions"])),
  tool("delete_skill", "Request archival of a user-authored Agent Skill in the connected Outpost workspace. Outpost asks the user to confirm before archiving it. System, bundled, plugin, and .agents skills are protected.", object({
    name: { ...string, minLength: 1, maxLength: 64, description: "Name of the user-authored Outpost skill to delete." },
  }, ["name"])),
  tool("create_plugin", "Save local product or tool operating knowledge as an Agent Plugins 1.0 package in ~/.outpost/plugins. Never use this for shared workspace procedures or durable organization knowledge. Do not add MCP servers or secrets. Pass replace=true to rewrite an existing local plugin.", object({
    name: { ...string, minLength: 1, maxLength: 64, description: "Lowercase plugin name with letters, numbers, dots, or hyphens." },
    description: { ...string, minLength: 1, maxLength: 400, description: "What this plugin package contains." },
    version: { ...string, maxLength: 32, description: "Defaults to 0.1.0." },
    skills: {
      type: "array",
      minItems: 1,
      items: object({
        name: { ...string, minLength: 1, maxLength: 64 },
        description: { ...string, minLength: 1, maxLength: 1024 },
        instructions: { ...string, minLength: 1, maxLength: 32000 },
        always_apply: { type: "boolean" },
      }, ["name", "description", "instructions"]),
      description: "One or more skills packaged under skills/*/SKILL.md.",
    },
    replace: { type: "boolean", description: "Rewrite an existing plugin with this name. Defaults to false." },
  }, ["name", "description", "skills"])),
  tool("request_mcp", "Ask the user to add an MCP connector in this chat. Use this when work needs an external service and the connector is missing, disabled, not attached, or needs sign-in. For a remote server pass url. For a local stdio server pass type=stdio with command and args, such as a venv python and [\"-m\", \"package.mcp_server\"]. To change an existing chat-added connector URL, pass the new full URL or use update_mcp. Set needs_oauth when the connector uses OAuth — Outpost walks the user through browser sign-in in this chat. Do not use this for live web search when web search is already built in. Do not explain MCP or send the user to Plugins or Settings.", object({
    name: { ...string, minLength: 1, maxLength: 80, description: "Connector or service name, such as Descript or Transistor." },
    reason: { ...string, maxLength: 400, description: "Short question shown on the card, such as why this connector is needed." },
    type: { type: "string", enum: ["http", "stdio"], description: "http for a remote URL. stdio for a local command." },
    url: { ...string, description: "Full MCP server URL when adding a missing remote connector, or the new URL when editing a chat-added connector." },
    command: { ...string, description: "Absolute local executable for a stdio MCP, such as /path/to/.venv/bin/python." },
    args: { type: "array", items: string, description: "Arguments for that command, such as [\"-m\", \"marketing_tool.mcp_server\"]." },
    cwd: { ...string, description: "Optional working directory for the local command." },
    needs_api_key: { type: "boolean", description: "True when the user must paste an API key to finish adding it." },
    api_key_hint: { ...string, maxLength: 160, description: "Where to find the key, such as transistor.fm → Account." },
    needs_oauth: { type: "boolean", description: "True when the user must sign in with OAuth in this chat before the connector will work." },
  }, ["name"])),
  tool("update_mcp", "Ask the user to change the URL, API key, or OAuth sign-in of an existing chat-added MCP connector. Read the current URL from list_teammates.mcp_servers and pass a full http(s) URL. Do not send the user to Plugins or Settings. Plugin-folder and Composio connectors cannot be edited.", object({
    name: { ...string, minLength: 1, maxLength: 80, description: "Installed connector name or id from list_teammates.mcp_servers." },
    url: { ...string, minLength: 1, description: "New full MCP server URL, including https:// and host. Not a path." },
    reason: { ...string, maxLength: 400, description: "Short question shown on the card." },
    needs_api_key: { type: "boolean", description: "True when the user should also paste a new API key." },
    api_key_hint: { ...string, maxLength: 160, description: "Where to find the key." },
    needs_oauth: { type: "boolean", description: "True when the user must sign in again with OAuth in this chat." },
    mcp_id: { ...string, description: "Optional connector id from list_teammates.mcp_servers." },
  }, ["name", "url"])),
  tool("list_canvases", "List presented canvases in this chat or across the workspace. Returns ids, titles, kinds, and summaries — not the full payload. Use get_canvas to read one, then present_canvas with the same id to replace it.", object({
    scope: { type: "string", enum: ["chat", "all"], description: "Defaults to this chat. Use all to search every teammate thread." },
    conversation_id: { ...string, description: "Limit to one conversation id. Overrides scope." },
    teammate_id: string,
    teammate_name: { ...string, description: "Limit to that teammate's direct thread." },
    kind: { type: "string", enum: CANVAS_KINDS, description: "Filter by primary kind." },
    query: { ...string, description: "Search title, summary, source, or notes." },
    shape: { type: "string", enum: CANVAS_SHAPES, description: "Only canvases planned as this shape." },
  })),
  tool("get_canvas", "Read the full payload of a presented canvas so you can refresh or cite it. Pass the list id or the stable canvas_id. Then call present_canvas with that same canvas_id to replace the card.", object({
    id: { ...string, minLength: 1, description: "Message id from list_canvases, or the stable canvas_id used to replace the card." },
  }, ["id"])),
  tool("present_canvas", PRESENT_CANVAS_DESCRIPTION, object({
    title: { ...string, minLength: 1, maxLength: 80, description: "Specific metric or report title, not “Metrics”." },
    id: { ...string, maxLength: 80, description: "Stable canvas id. Call again with the same id to replace this card." },
    question: { ...string, minLength: 1, maxLength: 300, description: "The one question this canvas answers for the reader, such as “Why did leads rise this month, and where should budget go?”" },
    shape: { type: "string", enum: CANVAS_SHAPES, description: "report: what changed and why. decision: which option. plan: steps and branches in order. map: what exists and how it connects. tool: what if I change X. queue: items to approve. brief: read aloud on a call. other: none of these." },
    replace: { type: "boolean", description: "Replace the existing card with this id. Defaults to true when id matches." },
    kind: { type: "string", enum: ["canvas"], description: "Canvas." },
    summary: { ...string, maxLength: 400, description: "One-sentence reading of the data." },
    source: { ...string, maxLength: 160, description: "Where the data came from." },
    time_range: { ...string, maxLength: 80, description: "Window such as last 7 days." },
    datasets: { type: "object", additionalProperties: { type: "array", items: {} }, description: "Named arrays of row objects the canvas reads with useDataset(name), such as { campaigns: [{ campaign: \"Brand\", period: \"current\", spend: 410, leads: 22 }] }. Raw numbers only. Omit to keep the datasets from the last save of this id; pass {} to clear them." },
    data_sources: { type: "array", items: { type: "object", properties: { dataset: string, tool: string, arguments: { type: "object" }, note: string }, required: ["dataset", "tool"] }, description: "For each dataset, the tool call that produced it, so a later “refresh this” can re-run the same calls." },
    canvas_source: { ...string, minLength: 1, maxLength: 262144, description: "Complete one-file TSX module. Default-export a React component and import only from orbit/canvas. Read data with useDataset. Use the typed SDK: Verdict, Stat, PeriodReport, charts, Table with typed columns, Board for flows, matrices, and site maps, Recommendation, ApprovalList, Slides, Slider with useCanvasState, Sources. The canvas skill lists every component by shape." },
  }, ["title", "question", "shape", "canvas_source"])),
  tool("add_canvas_to_project", "Add a local canvas to a Project as a related Document, or move it there from another Project. A canvas belongs to at most one Project.", object({
    id: { ...string, minLength: 1, description: "Message id from list_canvases, or the stable canvas_id." },
    project: { ...string, minLength: 1, description: "Project name or id." },
  }, ["id", "project"])),
  tool("delete_canvas", "Delete a canvas when the user asks to delete or remove it, in this chat or anywhere in the workspace. In one step this archives the Project Documents that point at it, deletes the canvas, and removes its card from the chat. Archived Documents can be restored; the canvas cannot. Call list_canvases with scope=all to find it by title, and ask which one only when several match.", object({
    id: { ...string, minLength: 1, description: "Message id from list_canvases, or the stable canvas_id." },
  }, ["id"])),
  tool("start_thread", "Start a new Outpost thread that runs your instruction on its own. Pass codebase to start it in that open folder, including this thread's own; leave codebase out for an Agent thread with no folder. Use this when the user asks for a new or separate thread. Do everything else in this thread yourself. The new thread does not report back here, so tell the user where it started.", object({
    instruction: { ...string, minLength: 1, maxLength: 8000, description: "Self-contained request for the new thread, including any context it needs from this chat." },
    codebase: { ...string, description: "Folder name or path from list_teammates.codebases. Leave out for an Agent thread with no folder." },
    title: { ...string, maxLength: 80, description: "Short title for the new thread." },
    model: { ...string, minLength: 1, description: "Model id from list_teammates.models for this thread. Omit for the destination default." },
    provider: { ...string, minLength: 1, description: "Provider id from the same catalog entry. Required when multiple providers offer that model id." },
    reasoning_effort: { ...string, enum: REASONING_EFFORTS, description: "Reasoning effort for this thread. Use xhigh for Max. Omit for the app default." },
  }, ["instruction"])),
  tool("update_codebase", "Point an open folder (a codebase from list_teammates.codebases) at another folder on disk, for example after the user renamed or moved it in Finder. Outpost keeps the same entry, so its threads, routines, Project link, pin and sidebar place carry over, and its threads use the new folder from their next run. The name follows the new folder unless the user gave the entry a custom name. Nothing on disk is moved or renamed. Use this only when the user asks to change or relink a folder.", object({
    codebase: { ...string, minLength: 1, description: "The folder entry to change: its id, name, or current path from list_teammates.codebases. The current path still works when that folder no longer exists." },
    folder: { ...string, minLength: 1, description: "Absolute path of the folder the entry should point at. It must exist and must not already be open in Outpost as another entry." },
  }, ["codebase", "folder"])),
  tool("organize_folders", "Group and color the open folders in Outpost's folder list. Only the list changes, never the folders on disk. When the user asks to sort or color their folders, call list_teammates for the folders with their current groups and colors, then choose for yourself and make every change in one call: a few short group names that fit how the folders are used, with no single-folder groups unless asked. Keep groups and colors the user already set unless they asked to redo them. Naming a group that does not exist creates it. Deletes and renames run before folder moves.", object({
    folders: { type: "array", minItems: 1, maxItems: 200, description: "Folders to change. Leave out color or group to keep it as it is.", items: object({
      folder: { ...string, minLength: 1, description: "Folder id, name, or path from list_teammates.codebases." },
      group: { ...string, maxLength: GROUP_NAME_LIMIT, description: "Group to put the folder in, created if it is new. An empty string takes it out of its group." },
      color: { ...string, enum: [...FOLDER_COLORS.map((color) => color.id), "automatic"], description: "Color of the folder's icon. automatic goes back to the one Outpost picks." },
    }, ["folder"]) },
    rename_groups: { type: "array", maxItems: 50, items: object({
      group: { ...string, minLength: 1, description: "Current group name." },
      name: { ...string, minLength: 1, maxLength: GROUP_NAME_LIMIT },
    }, ["group", "name"]) },
    delete_groups: { type: "array", maxItems: 50, items: string, description: "Groups to remove. Their folders stay open and move to No group." },
  })),
  tool("load_skill", "Load the full instructions of one available Agent Skill by name before doing work it covers. The prompt lists available skills with one-line descriptions; call this when a listed skill matches the task and its full instructions are not already in your context. Returns the skill's description, instructions, and root folder.", object({
    name: { ...string, minLength: 1, maxLength: 120, description: "The exact skill name from the available skills list." },
  }, ["name"])),
  tool("ask_user", "Ask the user a short multiple-choice question when a missing preference, scope, or routing decision would change the work, when a step only they can do (sign-in, passkey, code, captcha) must happen before you go on, or before a step that cannot be taken back. Outpost shows the question in this chat, marks the thread as waiting on them, and waits. Provide 2-4 short options, the finished state or the action first. Do not use this to narrate progress or confirm an obvious next step.", object({
    question: { ...string, minLength: 1, maxLength: 400, description: "The decision the user needs to make." },
    choices: { type: "array", items: { ...string, minLength: 1, maxLength: 80 }, minItems: 2, maxItems: 4, description: "Two to four short answers the user can pick." },
    allow_custom: { type: "boolean", description: "Allow the user to type their own answer. Defaults to true." },
  }, ["question", "choices"])),
];

export function normalizeAskUserRequest(args = {}) {
  const question = String(args.question || "").trim();
  if (!question) throw new Error("Enter a question.");
  if (question.length > 400) throw new Error("Keep the question under 400 characters.");
  const choices = (Array.isArray(args.choices) ? args.choices : [])
    .map((choice) => String(choice || "").trim())
    .filter(Boolean);
  if (choices.length < 2) throw new Error("Provide at least two choices.");
  if (choices.length > 4) throw new Error("Provide at most four choices.");
  if (choices.some((choice) => choice.length > 80)) throw new Error("Keep each choice under 80 characters.");
  return {
    question,
    choices,
    allowCustom: args.allow_custom !== false && args.allowCustom !== false,
  };
}

export function isDirectTeammate(value) {
  return Boolean(value?.id) && value.kind !== "group" && !Array.isArray(value.participantIds);
}

export function normalizeColor(value) {
  const color = String(value || "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(color) ? color.toLowerCase() : null;
}

export function normalizeShape(value) {
  const shape = String(value || "").trim().toLowerCase();
  return TEAMMATE_SHAPE_IDS.includes(shape) ? shape : null;
}

export function fallbackModelCatalog() {
  return [
    ...AI_PROVIDERS.map((provider) => ({ id: provider.value, models: [] })),
  ].filter((group) => group.models.length);
}

export function catalogGroups(modelCatalog) {
  if (Array.isArray(modelCatalog) && modelCatalog.some((group) => Array.isArray(group.models) && group.models.length)) {
    return modelCatalog;
  }
  return fallbackModelCatalog();
}

export function publicModelCatalog(catalog = []) {
  return catalogGroups(catalog).flatMap((group) => (Array.isArray(group.models) ? group.models : []).map((model) => {
    const id = String(model?.value || model?.id || "").trim();
    if (!id) return null;
    return {
      provider: group.id,
      id,
      name: String(model.label || model.name || id).trim(),
    };
  }).filter(Boolean));
}

export function workspaceToolInstructions(modelCatalog, { teamworkEnabled = true } = {}) {
  const models = publicModelCatalog(modelCatalog);
  const lines = models.map((model) => `- ${model.id} [${model.provider}] ${model.name}`);
  return [
    teamworkEnabled ? WORKSPACE_TOOL_INSTRUCTIONS : singleAgentToolInstructions(),
    teamworkEnabled ? SHARED_PROCEDURE_TOOL_INSTRUCTIONS : "",
    teamworkEnabled ? HANDOFF_TOOL_INSTRUCTIONS : SINGLE_AGENT_INSTRUCTIONS,
    teamworkEnabled
      ? "Outpost always has one built-in agent, Outpost. The user may rename and reconfigure it, but nobody can delete it. It is the default owner of the user's Todos and Projects and the workspace lead for setup, teammate configuration, delegation, and coordination."
      : "Outpost always has one built-in agent, Outpost. Nobody can delete it. It owns the user's Todos and Projects and works them directly.",
    "Canvases are built with the Outpost Canvas SDK. Follow the canvas skill: name the question, pick the shape, then present_canvas with question, shape, datasets, and one complete canvas_source TSX module. Prefer built-in orbit/canvas primitives over a markdown memo or hand-rolled markup. Default-export a React component, import only from orbit/canvas, and in present_canvas read numbers with useDataset instead of inlining them. Forms use onChange(value). Link takes href. useHostTheme() returns text.primary / bg.editor token groups. useCanvasAction supports compose, open-url, and open-file. Do not use fetch, network APIs, browser storage, relative imports, npm packages, or Node APIs. Outpost saves <id>.canvas.tsx plus a persistent .canvas.data.json state sidecar. A stable id rewrites the same managed canvas and hot-updates its card. Sample reports and self-contained canvases do not need Browser Use — do not call desktop tools first.",
    teamworkEnabled
      ? "When asked which models are available, list the catalog below. Teammate model fields are current assignments only — they are not the catalog. Do not say you only see assigned models, and do not send the user to a dropdown."
      : "When asked which models are available, list the catalog below. Do not send the user to a dropdown.",
    models.length
      ? `Available models you can assign:\n${lines.join("\n")}`
      : teamworkEnabled
        ? "Call list_teammates and use its models catalog before assigning a model."
        : "Call list_teammates and use its models catalog when asked which models are available.",
  ].filter(Boolean).join("\n\n");
}

export function normalizeProvider(value) {
  const providerId = migrateProviderId(String(value || "").trim().toLowerCase());
  return TEAMMATE_PROVIDER_IDS.includes(providerId) ? providerId : null;
}

export function resolveTeammateModel({ model, provider, providerId } = {}, catalog = fallbackModelCatalog()) {
  return resolveCatalogModel(String(model || "").trim(), normalizeProvider(provider || providerId), catalog);
}

// Match thread requests against the connected catalog, including native providers
// such as google-antigravity that aren't in the static Pi provider list.
function resolveCatalogModel(requestedModel, requestedProvider, catalog) {
  if (!requestedModel && !requestedProvider) return null;
  if (!requestedModel) throw new Error("Choose a model, not only a provider.");
  const groups = catalogGroups(catalog).filter((group) => Array.isArray(group.models) && group.models.length);
  const matches = groups.flatMap((group) => group.models
    .filter((option) => option.value === requestedModel || option.id === requestedModel)
    .map((option) => ({ providerId: group.id, model: option.value || option.id })));
  if (requestedProvider) {
    const match = matches.find((item) => item.providerId === requestedProvider);
    if (match) return match;
    throw new Error(`“${requestedModel}” is not available on ${requestedProvider}.`);
  }
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw new Error("That model exists on multiple providers. Also set provider.");
  throw new Error("Choose a connected model from the available catalog.");
}

export function publicTeammate(bot = {}, sections = []) {
  const sectionId = normalizeSectionId(bot.sectionId);
  const section = sections.find((item) => item.id === sectionId);
  return {
    id: bot.id,
    name: bot.name,
    title: bot.title || "",
    role: bot.role || "",
    color: bot.color,
    shape: bot.shape,
    notifications: Boolean(bot.notifications),
    model: bot.model || "",
    providerId: bot.providerId || "",
    skillsEnabled: bot.skillsEnabled !== false,
    allowedSkillIds: normalizeAllowedSkillIds(bot.allowedSkillIds),
    mcpEnabled: bot.mcpEnabled !== false,
    allowedMcpIds: normalizeAllowedMcpIds(bot.allowedMcpIds),
    sectionId,
    section: section?.name || null,
    canDelete: !isPrimaryAgent(bot),
  };
}

export function pickTeammateSettings(changes = {}) {
  const patch = {};
  if (changes.name !== undefined) {
    const name = String(changes.name || "").trim();
    if (name) patch.name = name;
  }
  if (changes.title !== undefined) patch.title = String(changes.title || "").trim();
  if (changes.role !== undefined) {
    const role = String(changes.role || "").trim();
    if (role) patch.role = role;
  }
  if (changes.color !== undefined) {
    const color = normalizeColor(changes.color);
    if (color) patch.color = color;
  }
  if (changes.shape !== undefined) {
    const shape = normalizeShape(changes.shape);
    if (shape) patch.shape = shape;
  }
  if (changes.notifications !== undefined) patch.notifications = Boolean(changes.notifications);
  if (changes.model !== undefined) patch.model = String(changes.model || "").trim();
  if (changes.providerId !== undefined) patch.providerId = normalizeProvider(changes.providerId) || "";
  if (changes.skillsEnabled !== undefined) patch.skillsEnabled = Boolean(changes.skillsEnabled);
  if (changes.allowedSkillIds !== undefined) patch.allowedSkillIds = normalizeAllowedSkillIds(changes.allowedSkillIds);
  if (changes.mcpEnabled !== undefined) patch.mcpEnabled = Boolean(changes.mcpEnabled);
  if (changes.allowedMcpIds !== undefined) patch.allowedMcpIds = normalizeAllowedMcpIds(changes.allowedMcpIds);
  if (changes.sectionId !== undefined) patch.sectionId = normalizeSectionId(changes.sectionId);
  return patch;
}

export function createTeammateRecord({
  id,
  name,
  role,
  title = "",
  color,
  shape,
  notifications = true,
  model = "",
  providerId = "",
  skillsEnabled = true,
  allowedSkillIds = null,
  mcpEnabled = true,
  allowedMcpIds = null,
  sectionId = "",
  existingCount = 0,
} = {}) {
  const trimmedName = String(name || "").trim();
  const trimmedRole = String(role || "").trim();
  if (!trimmedName) throw new Error("Enter a teammate name.");
  if (!trimmedRole) throw new Error("Enter a teammate description.");
  const resolvedColor = normalizeColor(color) || TEAMMATE_DEFAULT_COLORS[existingCount % TEAMMATE_DEFAULT_COLORS.length];
  const resolvedShape = normalizeShape(shape) || TEAMMATE_SHAPE_IDS[existingCount % TEAMMATE_SHAPE_IDS.length];
  const slug = trimmedName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "teammate";
  return {
    id: id || `bot-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    name: trimmedName,
    title: String(title || "").trim(),
    role: trimmedRole,
    color: resolvedColor,
    shape: resolvedShape,
    status: "idle",
    threadFinished: false,
    lastReadMessageId: null,
    holdUnread: false,
    notifications: Boolean(notifications),
    model: String(model || "").trim(),
    providerId: normalizeProvider(providerId) || "",
    reasoningEffort: "",
    speedMode: "",
    skillsEnabled: skillsEnabled !== false,
    allowedSkillIds: normalizeAllowedSkillIds(allowedSkillIds),
    mcpEnabled: mcpEnabled !== false,
    allowedMcpIds: normalizeAllowedMcpIds(allowedMcpIds),
    workspace: `~/Outpost/${slug}`,
    threadId: null,
    messages: [],
    messageQueue: [],
    queuePaused: false,
    activities: [],
    activityRunId: null,
    previousChats: [],
    chatArchives: [],
    chatTitle: "",
    chatTitleSource: "",
    sectionId: normalizeSectionId(sectionId),
    routines: [],
    computer: { provider: "browser", status: "not-started", instanceId: null, previewDataUrl: null },
  };
}

function activity(label, detail) {
  return { kind: "tool", label, detail };
}

/** A skill catalog entry by name, skill id, catalog id, or access key. */
function findSkillEntry(skills = [], requestedName = "") {
  if (!requestedName) return null;
  return skills.find((item) => {
    const keys = Array.isArray(item.keys) ? item.keys : [];
    return item.name === requestedName || item.skillId === requestedName || item.id === requestedName || keys.includes(requestedName);
  }) || null;
}

const WORKSPACE_TOOL_ACTIVITY = {
  list_teammates: { label: "Listed teammates", detail: () => "Workspace" },
  handoff_to_teammate: { label: "Delegated work", detail: (args) => args.teammate_name || args.teammate_id },
  create_teammate: { label: "Created teammate", detail: (args) => args.name },
  update_teammate: { label: "Updated teammate", detail: (args) => args.name || args.teammate_name },
  delete_teammate: { label: "Requested delete", detail: (args) => args.teammate_name || args.name },
  project_data: { label: "Project data", detail: () => "Database" },
  routine_data_read: { label: "Read routine data", detail: () => "Progress" },
  routine_checkpoint_save: { label: "Saved progress", detail: () => "Schedule" },
  list_routines: { label: "Listed routines", detail: () => "Workspace" },
  create_routine: { label: "Created routine", detail: (args) => args.name },
  update_routine: { label: "Updated routine", detail: (args) => args.name || args.routine_id },
  delete_routine: { label: "Deleted routine", detail: (args) => args.routine_id },
  review_skill_feedback: { label: "Reviewed feedback scope", detail: (args) => args.name || args.feedback_scope },
  create_skill: { label: "Created skill", detail: (args) => args.name },
  edit_skill: { label: "Proposed skill update", detail: (args) => args.name },
  delete_skill: { label: "Requested skill delete", detail: (args) => args.name },
  create_plugin: { label: "Created plugin", detail: (args) => args.name },
  request_mcp: { label: "Requested connector", detail: (args) => args.name },
  update_mcp: { label: "Requested connector update", detail: (args) => args.name },
  list_canvases: { label: "Listed canvases", detail: () => "Workspace" },
  get_canvas: { label: "Read canvas", detail: (args) => args.id },
  present_canvas: { label: "Presented canvas", detail: (args) => args.title },
  publish_canvas: { label: "Published canvas", detail: (args) => args.id },
  unpublish_canvas: { label: "Unpublished canvas", detail: (args) => args.id },
  add_canvas_to_project: { label: "Added canvas to Project", detail: (args) => args.project },
  delete_canvas: { label: "Deleted canvas", detail: (args) => args.id },
  ask_user: { label: "Asked the user", detail: (args) => args.question },
  start_thread: { label: "Started thread", detail: (args) => (startThreadFolder(args) || "Agent") },
  update_codebase: { label: "Changed folder", detail: (args) => args.folder || args.codebase },
  organize_folders: { label: "Organized folders", detail: (args) => (args.folders?.length ? `${args.folders.length} ${args.folders.length === 1 ? "folder" : "folders"}` : "Groups") },
};

/**
 * What the agent may tell the user about a new trigger. The signing secret
 * stays on the Schedules page so it never lands in a chat transcript.
 */
function publicTriggerRecord(trigger = {}) {
  return {
    id: trigger.id,
    source: trigger.source,
    url: trigger.url || null,
    verification: trigger.verification || null,
    form: trigger.form?.title || null,
    ...(trigger.slack ? {
      slack: {
        workspace: trigger.slack.workspace || null,
        event: trigger.slack.event || null,
        channels: (trigger.slack.channels || []).map((channel) => `#${channel.name}`),
        keywords: trigger.slack.keywords || [],
      },
    } : {}),
    events: Array.isArray(trigger.events) ? trigger.events : [],
    needs_secret: trigger.needs_secret === true,
    next_step: trigger.source === "webhook"
      ? (trigger.needs_secret
        ? "Paste the sender's signing secret into this routine on the Schedules page; until then every call is rejected."
        : "Copy the URL and signing secret from this routine on the Schedules page into the sending service.")
      : trigger.source === "slack"
        ? "Each matching Slack message starts a run. The user's own messages never do."
        : "Each new submission of this form starts a run.",
  };
}

function parseToolArgs(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value !== "string" || !value.trim()) return {};
  try { return JSON.parse(value); } catch { return {}; }
}

export function workspaceToolName(value) {
  return String(value || "").trim().replace(/^mcp__(?:outpost|orbit)_workspace__/, "");
}

export function isWorkspaceToolName(value) {
  return Object.hasOwn(WORKSPACE_TOOL_ACTIVITY, workspaceToolName(value));
}

export function summarizeWorkspaceToolCall(item = {}) {
  const name = workspaceToolName(item.tool || item.name);
  const spec = WORKSPACE_TOOL_ACTIVITY[name];
  const args = parseToolArgs(item.arguments || item.args);
  if (!spec) return { kind: "tool", label: name || "Workspace", detail: "Workspace" };
  return {
    kind: "tool",
    label: (name === "create_skill" && args.replace === true) || (name === "edit_skill" && args.mode === "apply") ? "Updated skill" : spec.label,
    detail: String(spec.detail(args) || spec.label).slice(0, 180),
  };
}

function snapshotFrom(teammates = [], sections = []) {
  return teammates.filter(isDirectTeammate).map((bot) => ({
    ...publicTeammate(bot, sections),
    workspaceRole: bot.workspaceRole,
    workspace: bot.workspace || "",
    sectionId: normalizeSectionId(bot.sectionId),
  }));
}

function resolveSectionAssignment(args = {}, sectionList = []) {
  if (args.section === undefined && args.sectionId === undefined) return {};
  const resolved = resolveTeammateSection(sectionList, args.section ?? args.sectionId);
  if (resolved.created) sectionList.push(resolved.created);
  return { sectionId: resolved.sectionId, created: resolved.created };
}

function findTeammate(snapshot, { teammate_id, teammate_name, id } = {}) {
  const teammateId = String(teammate_id || id || "").trim();
  const teammateName = String(teammate_name || "").trim().toLowerCase();
  if (teammateId) {
    const match = snapshot.find((bot) => bot.id === teammateId);
    if (!match) throw new Error("That teammate is not in this workspace.");
    return match;
  }
  if (teammateName) {
    const match = snapshot.find((bot) => String(bot.name || "").toLowerCase() === teammateName);
    if (!match) throw new Error(`No teammate named “${teammate_name}” is in this workspace.`);
    return match;
  }
  throw new Error("Choose a teammate by teammate_id or teammate_name.");
}

function assertUniqueName(snapshot, name, exceptId = null) {
  const normalized = String(name || "").trim().toLowerCase();
  if (snapshot.some((bot) => bot.id !== exceptId && String(bot.name || "").toLowerCase() === normalized)) {
    throw new Error(`A teammate named “${name.trim()}” already exists.`);
  }
}

function modelChangesFromArgs(args, catalog) {
  if (args.model === undefined && args.provider === undefined && args.providerId === undefined) return {};
  if (args.model === "" && !args.provider && !args.providerId) return { model: "", providerId: "" };
  return resolveTeammateModel(args, catalog) || {};
}

function resolveCatalogIds(values, catalog = []) {
  const ids = normalizeAllowedSkillIds(values);
  if (!ids) return null;
  return ids.map((value) => {
    const match = catalog.find((item) => {
      const keys = Array.isArray(item.keys) ? item.keys : [];
      return item.id === value || item.name === value || item.skillId === value || keys.includes(value);
    });
    return match?.id || value;
  });
}

function publicCatalogEntry(item = {}) {
  return {
    id: item.id,
    name: item.name,
    source: item.sourceLabel || "Outpost",
    ...(item.url ? { url: item.url } : {}),
    ...(item.command ? {
      transport: "stdio",
      command: item.command,
      args: Array.isArray(item.args) ? item.args : [],
      ...(item.cwd ? { cwd: item.cwd } : {}),
    } : {}),
    ...(item.editable ? { editable: true } : {}),
    ...(item.needsOauth || item.needs_oauth ? { needs_oauth: true, authorized: Boolean(item.authorized) } : {}),
    // Signed in through the Outpost account for this run; there is no connector sign-in to do.
    ...(item.accountManaged ? { signed_in_with: "Outpost account", authorized: Boolean(item.authorized) } : {}),
  };
}

function skillChangesFromArgs(args = {}, catalog = []) {
  const patch = {};
  if (args.skills_enabled !== undefined || args.skillsEnabled !== undefined) {
    patch.skillsEnabled = Boolean(args.skills_enabled ?? args.skillsEnabled);
  }
  if (args.allowed_skills !== undefined || args.allowedSkillIds !== undefined) {
    patch.allowedSkillIds = resolveCatalogIds(args.allowed_skills ?? args.allowedSkillIds, catalog);
  }
  return patch;
}

function mcpChangesFromArgs(args = {}, catalog = []) {
  const patch = {};
  if (args.mcp_enabled !== undefined || args.mcpEnabled !== undefined) {
    patch.mcpEnabled = Boolean(args.mcp_enabled ?? args.mcpEnabled);
  }
  if (args.allowed_mcps !== undefined || args.allowedMcpIds !== undefined) {
    patch.allowedMcpIds = resolveCatalogIds(args.allowed_mcps ?? args.allowedMcpIds, catalog);
  }
  return patch;
}

/** A color appears only when one was chosen, and a group only when the folder is in one. */
function publicCodebase(codebase = {}, group = "") {
  return {
    id: codebase.id,
    name: codebase.name,
    folder: codebase.workspace,
    ...(group ? { group } : {}),
    ...(codebase.folderColor ? { color: codebase.folderColor } : {}),
  };
}

function normalizeCodebases(codebases = []) {
  return (Array.isArray(codebases) ? codebases : [])
    .filter((codebase) => codebase?.id && typeof codebase.workspace === "string" && codebase.workspace)
    .map((codebase) => ({ id: String(codebase.id), name: String(codebase.name || codebase.workspace), workspace: codebase.workspace, folderColor: normalizeFolderColor(codebase.folderColor) }));
}

function trimFolder(value) {
  return String(value || "").trim().replace(/[\\/]+$/, "");
}

/** Match a codebase by id, folder path, or name (case-insensitive). */
export function findCodebase(codebases = [], value = "") {
  const wanted = String(value || "").trim();
  const available = codebases.map((codebase) => codebase.name).join(", ");
  if (!wanted) {
    throw new Error(available ? `Choose a codebase. Available codebases: ${available}.` : "No folders are open in Outpost. Ask the user to open one first.");
  }
  const byId = codebases.find((codebase) => codebase.id === wanted);
  if (byId) return byId;
  const byFolder = codebases.find((codebase) => trimFolder(codebase.workspace) === trimFolder(wanted));
  if (byFolder) return byFolder;
  const named = codebases.filter((codebase) => codebase.name.toLowerCase() === wanted.toLowerCase());
  if (named.length === 1) return named[0];
  if (named.length > 1) {
    throw new Error(`More than one codebase is named “${wanted}”. Pass the folder path instead: ${named.map((codebase) => codebase.workspace).join(", ")}.`);
  }
  throw new Error(available ? `No codebase named “${wanted}” is open in Outpost. Available codebases: ${available}.` : "No folders are open in Outpost. Ask the user to open one first.");
}

/** The folder start_thread targets. Older calls sent mode=code with codebase, or mode=work to mean Agent. */
function startThreadFolder(args = {}) {
  if (String(args.mode || "").trim().toLowerCase() === "work") return "";
  return String(args.codebase || "").trim();
}

export function createTeammateToolRuntime({
  teammates = [],
  codebases = [],
  folderGroups = {},
  projects = [],
  currentCodebaseId = "",
  sections = [],
  defaultNotifications = true,
  modelCatalog,
  skillCatalog = [],
  skillLibrary = [],
  mcpCatalog = [],
  accountMcpServers = [],
  searchProvider = "parallel",
  requestedByBotId = "",
  userPrompt = "",
  conversationId = "",
  canvases = [],
  canvasManager = null,
  canvasPublisher = null,
  pluginAuthor = null,
  skillEditor = null,
  runId = "",
  conversationText = "",
  teamworkEnabled = true,
  dataSession = null,
  routineTriggers = null,
  routineLimit = null,
  // Checks a folder on disk. The main process passes one; the renderer bundle cannot read the disk.
  resolveFolder = null,
  onMutation = () => {},
} = {}) {
  const sectionList = normalizeSections(sections);
  const snapshot = snapshotFrom(teammates, sectionList);
  const catalog = catalogGroups(modelCatalog);
  const skills = Array.isArray(skillCatalog) ? skillCatalog : [];
  const feedbackReview = createSkillFeedbackReview({
    prompt: userPrompt,
    conversationText,
    readSkill: (name) => {
      const entry = findSkillEntry(skills, name);
      if (!entry || !skillEditor) throw new Error("Read an editable skill from the available catalog first.");
      return skillEditor.read(entry);
    },
    onDecision: (decision) => onMutation({ type: "skill_feedback_reviewed", runId, decision }),
  });
  const connectors = Array.isArray(mcpCatalog) ? mcpCatalog : [];
  const codebaseList = normalizeCodebases(codebases);
  let groupState = { groups: folderGroups?.groups || [], assignments: folderGroups?.assignments || {} };
  const groupNameOf = (codebaseId) => groupState.groups.find((group) => group.id === groupState.assignments[codebaseId])?.name || "";
  const existingGroup = (name) => {
    const group = findFolderGroup(groupState.groups, name);
    if (group) return group;
    throw new Error(groupState.groups.length ? `No folder group is named “${name}”. Groups: ${groupState.groups.map((item) => item.name).join(", ")}.` : "There are no folder groups yet. Put folders in a group to create one.");
  };
  const currentConversationId = String(conversationId || requestedByBotId || "").trim();
  let canvasStore = (Array.isArray(canvases) ? canvases : []).map(normalizeWorkspaceCanvasRecord).filter(Boolean);
  const routineStore = new Map(teammates.filter(isDirectTeammate).map((bot) => [
    bot.id,
    (Array.isArray(bot.routines) ? bot.routines : []).map((routine) => normalizeRoutine(routine)).filter(Boolean),
  ]));
  const codebaseOwners = (Array.isArray(codebases) ? codebases : [])
    .filter((codebase) => codebaseList.some((item) => item.id === String(codebase?.id || "")))
    .map((codebase) => ({
      id: String(codebase.id),
      name: String(codebase.name || codebase.workspace),
      workspace: codebase.workspace,
      kind: "codebase",
      projectLink: normalizeProjectLink(codebase.projectLink),
    }));
  for (const codebase of Array.isArray(codebases) ? codebases : []) {
    if (!codebaseOwners.some((owner) => owner.id === String(codebase?.id || ""))) continue;
    routineStore.set(String(codebase.id), (Array.isArray(codebase.routines) ? codebase.routines : []).map((routine) => normalizeRoutine(routine)).filter(Boolean));
  }
  const projectList = (Array.isArray(projects) ? projects : []).map((project) => normalizeProjectLink(project)).filter(Boolean);
  let askedUser = false;

  function ownerFromArgs(args = {}) {
    const teammateId = String(args.teammate_id || "").trim();
    const teammateName = String(args.teammate_name || "").trim();
    if (teammateId || teammateName) return findTeammate(snapshot, args);
    const self = snapshot.find((bot) => bot.id === requestedByBotId);
    if (self) return self;
    throw new Error("Choose a teammate by teammate_id or teammate_name.");
  }

  function codebaseOwner(value) {
    const codebase = findCodebase(codebaseList, value);
    return codebaseOwners.find((owner) => owner.id === codebase.id);
  }

  /** A new routine runs where it was asked for: the named folder or teammate, else this thread's own folder, else the agent. */
  function routineOwnerForCreate(args = {}) {
    if (args.codebase) return codebaseOwner(args.codebase);
    if (args.teammate_id || args.teammate_name) return ownerFromArgs(args);
    const currentFolder = codebaseOwners.find((owner) => owner.id === currentCodebaseId);
    if (currentFolder && !args.project) return currentFolder;
    const self = snapshot.find((bot) => bot.id === requestedByBotId);
    if (self) return self;
    const agent = snapshot.find((bot) => isPrimaryAgent(bot)) || snapshot[0];
    if (agent) return agent;
    throw new Error("Choose a teammate by teammate_id or teammate_name.");
  }

  /** A Project by id or exact name (case-insensitive). */
  function findProject(value) {
    const wanted = String(value || "").trim();
    const available = projectList.map((project) => project.name).join(", ");
    const match = projectList.find((project) => project.id === wanted)
      || projectList.filter((project) => project.name.toLowerCase() === wanted.toLowerCase()).at(0);
    if (match) return match;
    throw new Error(available ? `No Project named “${wanted}”. Available Projects: ${available}.` : "No Projects are loaded in this workspace.");
  }

  /** A canvas by message id or stable id, preferring this chat's copy. */
  function findCanvasRecord(value) {
    const requestedId = String(value || "").trim();
    const record = canvasStore.find((item) => {
      const conversation = item.conversation_id || item.conversationId || "";
      return conversation === currentConversationId && [item.id, item.canvas_id, item.canvas?.id].includes(requestedId);
    }) || findWorkspaceCanvas(canvasStore, requestedId);
    if (!record) throw new Error("No canvas matches that id. Call list_canvases first.");
    return record;
  }

  /** Publications are keyed by the canvas storage id, which can differ from the canvas id. */
  function publishableCanvas(value) {
    const record = findCanvasRecord(value);
    const title = record.title || record.canvas?.title || "Canvas";
    const fileId = record.canvas?.kind === "canvas" ? String(record.canvas.file?.id || "").trim() : "";
    if (!fileId) throw new Error(`“${title}” is not a canvas. Only canvases can be published.`);
    return { fileId, title };
  }

  function requirePublisher() {
    if (!canvasPublisher) throw new Error("Canvas publishing is unavailable in this runtime.");
    return canvasPublisher;
  }

  async function publicationsByCanvas() {
    if (!canvasPublisher?.list) return {};
    try {
      return (await canvasPublisher.list()) || {};
    } catch {
      return {};
    }
  }

  function publicationFields(publication) {
    return publication?.live
      ? { published: true, public_url: publication.url || "", published_at: publication.publishedAt || "" }
      : { published: false };
  }

  function routineOwners(args = {}) {
    if (args.codebase) return [codebaseOwner(args.codebase)];
    if (args.teammate_id || args.teammate_name) return [findTeammate(snapshot, args)];
    return [...snapshot, ...codebaseOwners];
  }

  function listedRoutines(owner) {
    return (routineStore.get(owner.id) || []).map((routine) => publicRoutineRecord(routine, owner)).filter(Boolean);
  }

  /** The one routine `routine_id` names, searched across every owner or only the teammate filter. */
  function findRoutineForEdit(args = {}) {
    const routineId = String(args.routine_id || "").trim();
    if (!routineId) throw new Error("Choose a routine_id from list_routines.");
    // codebase on update_routine names where to move the routine, so it never narrows this lookup.
    const owners = routineOwners({ teammate_id: args.teammate_id, teammate_name: args.teammate_name });
    const matches = owners.flatMap((owner) => (routineStore.get(owner.id) || [])
      .filter((routine) => routine.id === routineId)
      .map((routine) => ({ owner, routine })));
    if (!matches.length) throw new Error(`That routine was not found: no routine has the id “${routineId}”. Call list_routines to choose an existing routine.`);
    if (matches.length > 1) throw new Error("That routine id matches multiple teammates. Also provide teammate_id from list_routines.");
    return matches[0];
  }

  /**
   * Where update_routine puts a routine when it passes codebase or project, or
   * null when it stays on its owner with its Project unchanged. A folder
   * routine belongs to its folder's Project; an agent routine stores its own.
   * Leaving a folder keeps the folder's Project unless project says otherwise.
   *
   * @returns {{owner: object, project: object|null}|null}
   */
  function routinePlacement(owner, routine, args = {}) {
    const { codebase, project } = args;
    if (codebase === undefined && project === undefined) return null;
    if (codebase !== undefined && typeof codebase !== "string") throw new Error("codebase must be text: a folder name, id, or path, or an empty string to move the routine out of its folder.");
    if (project !== undefined && typeof project !== "string") throw new Error("project must be text: a Project name or id, or an empty string to clear it.");
    const folder = String(codebase || "").trim();
    const wanted = project === undefined ? undefined : String(project).trim() ? findProject(project) : null;
    if (folder) {
      const target = codebaseOwner(folder);
      const link = normalizeProjectLink(target.projectLink);
      if (wanted !== undefined && !(wanted ? sameProject(wanted, link) : !link)) {
        throw new Error(`A routine in a folder belongs to that folder's Project${link ? ` (${link.name})` : ", and the " + target.name + " folder has none"}. Leave out project, or link the folder to the Project first.`);
      }
      return { owner: target, project: null };
    }
    if (codebase === undefined && owner.kind === "codebase") {
      const link = normalizeProjectLink(owner.projectLink);
      if (wanted ? sameProject(wanted, link) : !link) return null;
      throw new Error(`This routine runs in the ${owner.name} folder and takes its Project from that folder${link ? ` (${link.name})` : ""}. To run it with no folder${wanted ? ` under ${wanted.name}` : ""}, also pass codebase as an empty string.`);
    }
    const agent = owner.kind === "codebase" ? snapshot.find((bot) => isPrimaryAgent(bot)) || snapshot[0] : owner;
    if (!agent) throw new Error("No agent is available to run this routine without a folder.");
    return { owner: agent, project: wanted === undefined ? routineProject(owner, routine) : wanted };
  }

  async function configureTracking(owner, routine, profile) {
    if (!dataSession || dataSession.scheduled) throw new Error("Configure tracking from a connected chat.");
    await dataSession.configure(routine.id, {
      ...profile, name: routine.name, scope_record_id: routineProject(owner, routine)?.id || null,
      folder_id: owner.kind === "codebase" ? owner.id : null,
    });
  }

  return {
    tools: OUTPOST_TEAMMATE_TOOLS.filter((item) => (teamworkEnabled || !SINGLE_AGENT_HIDDEN_TOOLS.has(item.name))),
    async executeTool(name, args = {}) {
      if (!teamworkEnabled && SINGLE_AGENT_HIDDEN_TOOLS.has(name)) {
        throw new Error("Outpost has one agent. Do this work yourself.");
      }

      if (name === "load_skill") {
        const loaded = loadSkillFromLibrary(skillLibrary, args.name);
        if (!loaded) {
          const names = (Array.isArray(skillLibrary) ? skillLibrary : []).map((skill) => skill.name).filter(Boolean);
          throw new Error(names.length
            ? `No skill named "${String(args.name || "").trim()}" is available. Available skills: ${names.join(", ")}.`
            : "No skills are available in this run.");
        }
        return {
          text: JSON.stringify(loaded, null, 2),
          activity: activity("Loaded skill", loaded.name),
        };
      }

      if (name === "list_teammates") {
        const models = publicModelCatalog(catalog);
        return {
          text: JSON.stringify({
            note: "models is the full connected catalog you can assign. Teammate model fields are current assignments only. When asked which models are available, list models — do not say you only see assigned models.",
            models,
            teammates: snapshot.map((bot) => publicTeammate(bot, sectionList)),
            sections: sectionList.map((section) => ({ id: section.id, name: section.name })),
            skills: skills.map(publicCatalogEntry),
            mcp_servers: [...connectors.map(publicCatalogEntry), ...(Array.isArray(accountMcpServers) ? accountMcpServers : []).map(publicCatalogEntry)],
            codebases: codebaseList.map((codebase) => publicCodebase(codebase, groupNameOf(codebase.id))),
            folder_groups: groupState.groups.map((group) => group.name),
          }, null, 2),
          activity: activity("Listed teammates", `${snapshot.length} in this workspace`),
        };
      }

      if (name === "handoff_to_teammate") {
        const source = snapshot.find((bot) => bot.id === requestedByBotId);
        if (!source) throw new Error("Only a running Outpost teammate can hand work to another teammate.");
        const target = findTeammate(snapshot, args);
        if (target.id === source.id) throw new Error("Choose a different teammate for this handoff.");
        const brief = String(args.brief || "").trim();
        if (!brief) throw new Error("Include a self-contained brief for the teammate.");
        const handoffId = `handoff-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        onMutation({
          type: "handoff_requested",
          handoffId,
          sourceBotId: source.id,
          sourceBotName: source.name,
          targetBotId: target.id,
          targetBotName: target.name,
          brief,
        });
        return {
          text: JSON.stringify({
            handoff_id: handoffId,
            status: "queued",
            from: { teammate_id: source.id, name: source.name },
            to: { teammate_id: target.id, name: target.name },
            completion: "Outpost will automatically return the completed result in a hidden follow-up. Do not poll or ask the user to mention the teammate.",
          }, null, 2),
          activity: activity("Delegated work", target.name),
        };
      }

      if (name === "create_teammate") {
        const resolvedModel = modelChangesFromArgs(args, catalog);
        const sectionResult = resolveSectionAssignment(args, sectionList);
        const teammate = createTeammateRecord({
          name: args.name,
          role: args.role,
          title: args.title,
          color: args.color,
          shape: args.shape,
          notifications: args.notifications ?? defaultNotifications,
          ...resolvedModel,
          ...skillChangesFromArgs(args, skills),
          ...mcpChangesFromArgs(args, connectors),
          sectionId: sectionResult.sectionId,
          existingCount: snapshot.length,
        });
        assertUniqueName(snapshot, teammate.name);
        snapshot.push(publicTeammate(teammate, sectionList));
        routineStore.set(teammate.id, []);
        if (sectionResult.created) onMutation({ type: "section_created", section: sectionResult.created });
        onMutation({ type: "created", teammate });
        return {
          text: JSON.stringify({ created: publicTeammate(teammate, sectionList) }, null, 2),
          activity: activity("Created teammate", teammate.name),
        };
      }

      if (name === "update_teammate") {
        const current = findTeammate(snapshot, args);
        const sectionResult = resolveSectionAssignment(args, sectionList);
        const changes = {
          ...pickTeammateSettings({ ...args, model: undefined, providerId: undefined }),
          ...modelChangesFromArgs(args, catalog),
          ...skillChangesFromArgs(args, skills),
          ...mcpChangesFromArgs(args, connectors),
          ...(sectionResult.sectionId !== undefined ? { sectionId: sectionResult.sectionId } : {}),
        };
        if (changes.color === undefined && args.color !== undefined) throw new Error("Use a hex color like #f4c7a8.");
        if (changes.shape === undefined && args.shape !== undefined) throw new Error(`Choose a shape: ${TEAMMATE_SHAPE_IDS.join(", ")}.`);
        if (!Object.keys(changes).length) throw new Error("Provide a name, title, description, color, shape, model, skill access, MCP access, or section to update.");
        if (changes.name) assertUniqueName(snapshot, changes.name, current.id);
        Object.assign(current, changes);
        if (sectionResult.created) onMutation({ type: "section_created", section: sectionResult.created });
        onMutation({ type: "updated", teammateId: current.id, changes });
        return {
          text: JSON.stringify({ updated: publicTeammate(current, sectionList) }, null, 2),
          activity: activity("Updated teammate", current.name),
        };
      }

      if (name === "delete_teammate") {
        const current = findTeammate(snapshot, args);
        if (isPrimaryAgent(current)) {
          throw new Error("Outpost's primary agent cannot be deleted. You can rename or reconfigure it instead.");
        }
        const requestedBy = String(requestedByBotId || "").trim();
        onMutation({
          type: "delete_requested",
          teammateId: current.id,
          name: current.name,
          requestedByBotId: requestedBy || null,
        });
        return {
          text: JSON.stringify({
            pending_confirmation: true,
            delete_requested: {
              teammate_id: current.id,
              name: current.name,
              requested_by_bot_id: requestedBy || null,
              self_delete: Boolean(requestedBy && requestedBy === current.id),
            },
            message: `Deletion of “${current.name}” was requested. The user must approve it in this chat before the teammate is removed. Do not assume they were deleted.`,
          }, null, 2),
          activity: activity("Requested delete", current.name),
        };
      }

      if (name === "start_thread") {
        const instruction = String(args.instruction || "").trim();
        if (!instruction) throw new Error("Include the instruction for the new thread.");
        if (instruction.length > 8000) throw new Error("Keep the instruction under 8000 characters.");
        for (const key of ["model", "provider"]) {
          if (args[key] !== undefined && (typeof args[key] !== "string" || !args[key].trim())) {
            throw new Error(`Choose a ${key} from list_teammates.models or omit ${key}.`);
          }
        }
        const selection = resolveCatalogModel(args.model?.trim(), args.provider?.trim(), catalog);
        const effort = args.reasoning_effort;
        if (effort !== undefined && !REASONING_EFFORTS.includes(effort)) {
          throw new Error(`Choose a reasoning_effort of ${REASONING_EFFORTS.join(", ")}.`);
        }
        const modelSettings = { ...selection, ...(effort && { reasoningEffort: effort }) };
        const folder = startThreadFolder(args);
        // An older call with mode=code still needs its folder named.
        const target = folder || String(args.mode || "").trim().toLowerCase() === "code" ? findCodebase(codebaseList, folder) : null;
        const current = codebaseList.find((codebase) => codebase.id === currentCodebaseId);
        const source = { id: requestedByBotId, codebase: current?.name || "" };
        const title = String(args.title || "").trim().slice(0, 80);
        onMutation({
          type: "thread_requested",
          requestId: `thread-start-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
          targetId: target?.id || "",
          targetName: target?.name || "",
          modelSettings,
          instruction,
          title,
          source,
        });
        const where = target ? `a new thread in the ${target.name} folder` : "a new Agent thread";
        return {
          text: JSON.stringify({
            started: {
              ...(target ? { codebase: publicCodebase(target) } : { agent: true }),
              title: title || null,
              ...(selection && { model: selection.model, provider: selection.providerId }),
              reasoning_effort: effort,
            },
            message: `Outpost is starting ${where} with your instruction. It runs on its own and does not report back to this chat. Tell the user where to find it.`,
          }, null, 2),
          activity: activity("Started thread", target ? target.name : "Agent"),
        };
      }

      if (name === "organize_folders") {
        const list = (value) => (Array.isArray(value) ? value : []);
        // Check everything first, so a mistake in one entry changes nothing.
        const deleteGroups = list(args.delete_groups).map((group) => existingGroup(group).name);
        const renameGroups = list(args.rename_groups).map((entry) => {
          const from = existingGroup(entry?.group);
          const to = normalizeGroupName(entry?.name);
          if (!to) throw new Error(`Enter a new name for “${from.name}”.`);
          const taken = findFolderGroup(groupState.groups, to);
          if (taken && taken.id !== from.id) throw new Error(`A group named “${taken.name}” already exists. Move the folders into it and delete “${from.name}” instead.`);
          return { from: from.name, to };
        });
        const folders = list(args.folders).map((entry) => {
          const target = findCodebase(codebaseList, entry?.folder);
          const change = { codebaseId: target.id };
          if (entry.group !== undefined) change.group = normalizeGroupName(entry.group);
          if (entry.color !== undefined) {
            change.color = normalizeFolderColor(entry.color);
            if (!change.color && String(entry.color).trim().toLowerCase() !== "automatic") {
              throw new Error(`“${entry.color}” is not a folder color. Use ${FOLDER_COLORS.map((color) => color.id).join(", ")}, or automatic.`);
            }
          }
          if (change.group === undefined && change.color === undefined) throw new Error(`Give ${target.name} a group or a color.`);
          return change;
        });
        if (!folders.length && !renameGroups.length && !deleteGroups.length) throw new Error("Name at least one folder or group to change.");
        const change = { deleteGroups, renameGroups, folders };
        groupState = applyGroupChanges(groupState, change, () => `folder-group-${randomCanvasId()}`);
        for (const { codebaseId, color } of folders) {
          if (color !== undefined) codebaseList.find((codebase) => codebase.id === codebaseId).folderColor = color;
        }
        onMutation({ type: "folders_organized", change });
        const inGroup = (group) => codebaseList.filter((codebase) => groupNameOf(codebase.id) === group).map((codebase) => codebase.name);
        return {
          text: JSON.stringify({
            groups: groupState.groups.map((group) => ({ name: group.name, folders: inGroup(group.name) })),
            no_group: inGroup(""),
            changed_folders: folders.map(({ codebaseId }) => publicCodebase(codebaseList.find((codebase) => codebase.id === codebaseId), groupNameOf(codebaseId))),
            message: "The folder list is updated. Nothing on disk moved.",
          }, null, 2),
          activity: activity("Organized folders", folders.length ? `${folders.length} ${folders.length === 1 ? "folder" : "folders"}` : "Groups"),
        };
      }

      if (name === "update_codebase") {
        const target = findCodebase(codebaseList, args.codebase);
        if (typeof resolveFolder !== "function") throw new Error("Outpost cannot check folders here. Ask the user to choose Change folder… on the folder in the sidebar.");
        let folder;
        try {
          folder = await resolveFolder(args.folder);
        } catch (error) {
          throw new Error(`${error.message} Pass the absolute path of an existing folder.`);
        }
        const conflict = codebaseFolderConflict(codebaseList, target.id, folder);
        if (conflict) throw new Error(`${codebaseFolderConflictMessage(conflict, folder)} Choose a different folder, or remove that entry first.`);
        const previous = { ...target };
        if (normalizeFolderPath(target.workspace) !== folder) {
          const changed = changeCodebaseFolder(target, folder);
          Object.assign(target, { name: changed.name, workspace: changed.workspace });
          const owner = codebaseOwners.find((item) => item.id === target.id);
          if (owner) Object.assign(owner, { name: changed.name, workspace: changed.workspace });
          onMutation({ type: "codebase_folder_changed", codebaseId: target.id, folder });
        }
        return {
          text: JSON.stringify({
            codebase: publicCodebase(target, groupNameOf(target.id)),
            previous_folder: previous.workspace,
            message: previous.workspace === target.workspace
              ? `${target.name} already points at ${folder}. Nothing changed.`
              : `${previous.name} now points at ${folder}${previous.name === target.name ? "" : ` and is named ${target.name}`}. Its threads, routines and Project link are unchanged, and its threads use the new folder from their next run. Nothing on disk was moved.`,
          }, null, 2),
          activity: activity("Changed folder", target.name),
        };
      }

      if (["project_data", "routine_data_read", "routine_checkpoint_save"].includes(name)) {
        if (!dataSession) throw new Error("Connect your Outpost account to use Project data.");
        let result;
        if (name === "project_data") {
          try {
            result = await dataSession.rows({ ...args, project: dataSession.scheduled ? undefined : findProject(args.project).id });
          } catch (error) {
            if (!error.conflict) throw error;
            result = { conflict: error.conflict };
          }
        } else if (name === "routine_data_read") {
          result = dataSession.scheduled ? await dataSession.read() : await dataSession.profile(findRoutineForEdit(args).routine.id);
        } else result = await dataSession.save(args);
        return { text: JSON.stringify(result), activity: activity(WORKSPACE_TOOL_ACTIVITY[name].label, args.action || "Schedule") };
      }
      if (name === "list_routines") {
        const owners = routineOwners(args);
        const routines = owners.flatMap((owner) => listedRoutines(owner));
        return {
          text: JSON.stringify({ routines, current_time: new Date().toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }, null, 2),
          activity: activity("Listed routines", `${routines.length} scheduled`),
        };
      }

      if (name === "create_routine") {
        const owner = routineOwnerForCreate(args);
        if (args.allow_git_writes === true && owner.kind !== "codebase") throw new Error("allow_git_writes only applies to a codebase routine. Pass codebase too.");
        const triggerSource = routineTriggerSource(args.when);
        if (triggerSource === "form" && !String(args.form || "").trim()) throw new Error("Name the form this routine should watch.");
        const scheduleArgs = triggerSource ? { ...args, when: undefined } : args;
        const project = owner.kind !== "codebase" && args.project ? findProject(args.project) : null;
        let routine = project ? updateRoutine(createRoutineFromToolArgs(scheduleArgs), { project }) : createRoutineFromToolArgs(scheduleArgs);
        const current = routineStore.get(owner.id) || [];
        if (current.some((item) => String(item.name || "").toLowerCase() === routine.name.toLowerCase())) {
          throw new Error(`A routine named “${routine.name}” already exists for ${owner.name}.`);
        }
        if (typeof routineLimit === "function") {
          const total = [...routineStore.values()].reduce((sum, list) => sum + list.length, 0);
          const blocked = await routineLimit(total);
          if (blocked) throw new Error(blocked);
        }
        let trigger = null;
        if (triggerSource) {
          if (typeof routineTriggers !== "function") throw new Error("Webhook, form, and Slack routines need a connected Outpost account.");
          const list = (value) => (Array.isArray(value) ? value.map((item) => String(item).trim()).filter(Boolean) : []);
          const events = list(args.events);
          const slackEvent = SLACK_TRIGGER_EVENTS.includes(args.slack_event) ? args.slack_event : "mention";
          if (triggerSource === "slack" && slackEvent === "channel_message" && !list(args.slack_channels).length) throw new Error("Name the Slack channels this routine should watch in slack_channels.");
          ({ trigger } = await routineTriggers({
            action: "create",
            attributes: {
              name: routine.name,
              source: triggerSource,
              ...(triggerSource === "webhook"
                ? { verification: TRIGGER_VERIFICATIONS.includes(args.verification) ? args.verification : "orbit", ...(events.length ? { events } : {}) }
                : triggerSource === "slack"
                  ? {
                    slack_workspace: await slackWorkspaceForRoutine(routineTriggers, args.slack_workspace),
                    slack_event: slackEvent,
                    ...(slackEvent === "channel_message" ? { slack_channels: list(args.slack_channels) } : {}),
                    ...(list(args.keywords).length ? { keywords: list(args.keywords) } : {}),
                  }
                  : { form_id: String(args.form).trim() }),
            },
          }));
          routine = updateRoutine(routine, {
            trigger: trigger.source === "slack"
              ? slackTriggerSnapshot(trigger)
              : { id: trigger.id, source: trigger.source, formId: trigger.form?.id || "", formTitle: trigger.form?.title || "" },
          });
        }
        if (args.data_profile) {
          try {
            await configureTracking(owner, routine, args.data_profile);
          } catch (error) {
            if (trigger) await routineTriggers({ action: "delete", id: trigger.id });
            throw error;
          }
          routine = updateRoutine(routine, { tracking: true });
        }
        routineStore.set(owner.id, [...current, routine]);
        onMutation({ type: "routine_created", teammateId: owner.id, routine });
        return {
          text: JSON.stringify({
            created: publicRoutineRecord(routine, owner),
            ...(trigger ? { trigger: publicTriggerRecord(trigger) } : {}),
          }, null, 2),
          activity: activity("Created routine", routine.name),
        };
      }

      if (name === "update_routine") {
        const { owner, routine: current } = findRoutineForEdit(args);
        const routineId = current.id;
        const placement = routinePlacement(owner, current, args);
        const target = placement?.owner || owner;
        const moved = target.id !== owner.id;
        if (args.allow_git_writes === true && target.kind !== "codebase") throw new Error("allow_git_writes only applies to a routine that runs in a codebase.");
        if (routineTriggerSource(args.when) || (current.trigger && ["when", "run_at", "time", "minute", "weekday", "month_day", "interval_value", "interval_unit", "weekdays", "cron"].some((key) => args[key] !== undefined))) {
          throw new Error("Switching a routine between a schedule and a webhook, form, or Slack trigger happens on the Schedules page. Ask the user to change it there, or create a new routine.");
        }
        const placementKeys = new Set(["routine_id", "teammate_id", "teammate_name", "codebase", "project"]);
        const fieldChange = Object.keys(args).some((key) => !placementKeys.has(key) && args[key] !== undefined);
        // With no field to change and no move, this throws the "provide a change" error.
        const changes = fieldChange || !placement ? routineChangesFromToolArgs(current, args) : {};
        // The Project changes only when the call names one or the routine changes owner.
        if (placement && (moved || args.project !== undefined)) changes.project = placement.project;
        // Commit and push belongs to a folder; a routine leaving one does not carry it to the next.
        if (moved && target.kind !== "codebase" && current.allowGitWrites) changes.allowGitWrites = false;
        if (!Object.keys(changes).length && !moved) throw new Error("That routine already runs there. Provide a name, instruction, schedule, enabled, category, allow_git_writes, codebase, or project change.");
        const routine = updateRoutine(current, changes);
        const siblings = routineStore.get(target.id) || [];
        if (siblings.some((item) => item.id !== routineId && item.name.trim().toLowerCase() === routine.name.toLowerCase())) {
          throw new Error(`A routine named “${routine.name}” already exists for ${target.name}.`);
        }
        if (current.tracking && placement && !args.data_profile) {
          const scope = (bot, item) => routineProject(bot, item)?.id || (bot.kind === "codebase" ? bot.id : null);
          if (scope(owner, current) !== scope(target, routine)) {
            throw new Error("Review the tracking profile and include data_profile with the new bindings and a confirmed progress reset to move this schedule.");
          }
        }
        if (args.data_profile) await configureTracking(target, routine, args.data_profile);
        if (moved) {
          routineStore.set(owner.id, (routineStore.get(owner.id) || []).filter((item) => item.id !== routineId));
          routineStore.set(target.id, [...siblings, routine]);
          onMutation({ type: "routine_moved", teammateId: owner.id, targetId: target.id, routineId, changes });
        } else {
          routineStore.set(owner.id, siblings.map((item) => item.id === routineId ? routine : item));
          onMutation({ type: "routine_updated", teammateId: owner.id, routineId, changes });
        }
        return {
          text: JSON.stringify({
            updated: publicRoutineRecord(routine, target),
            ...(moved ? { moved_from: publicRoutineRecord(current, owner).runs_in === "folder" ? `the ${owner.name} folder` : "the agent" } : {}),
          }, null, 2),
          activity: activity(moved ? "Moved routine" : "Updated routine", routine.name),
        };
      }

      if (name === "delete_routine") {
        const { owner, routine } = findRoutineForEdit(args);
        routineStore.set(owner.id, (routineStore.get(owner.id) || []).filter((item) => item.id !== routine.id));
        onMutation({ type: "routine_deleted", teammateId: owner.id, routineId: routine.id, name: routine.name });
        return {
          text: JSON.stringify({
            deleted: { id: routine.id, name: routine.name, teammate_id: owner.id, teammate_name: owner.name || null, trigger_id: routine.trigger?.id || null },
            message: `Deleted “${routine.name}”${routine.trigger ? " and its trigger, whose URL stops accepting calls" : ""}. This cannot be undone.`,
          }, null, 2),
          activity: activity("Deleted routine", routine.name),
        };
      }

      if (name === "review_skill_feedback") {
        const decision = await feedbackReview.review(args);
        return {
          text: JSON.stringify(decision, null, 2),
          activity: activity("Reviewed feedback scope", decision.status === "no_update" ? "No skill update needed" : decision.name),
        };
      }

      if (name === "edit_skill") {
        if (!skillEditor) throw new Error("Skill editing is unavailable in this runtime.");
        const requestedName = String(args.name || "").trim();
        const entry = findSkillEntry(skills, requestedName);
        if (!entry) {
          const names = skills.map((item) => item.name).filter(Boolean);
          throw new Error(names.length ? `No skill named “${requestedName}”. Available skills: ${names.join(", ")}.` : "No skills are available in this run.");
        }
        const edits = normalizeSkillEdits(args.edits);
        if (args.mode === "apply") {
          const saved = await skillEditor.apply({ entry, edits });
          onMutation({
            type: "skill_updated",
            name: saved.name,
            description: saved.description,
            root: saved.root || null,
            replaced: true,
            skills: saved.skills || [],
            changes: saved.changes || null,
          });
          return {
            text: JSON.stringify({ updated: { name: saved.name }, message: `“${saved.name}” is saved. Outpost shows the change in this chat.` }, null, 2),
            activity: activity("Updated skill", saved.name),
          };
        }
        if (args.mode !== "propose") throw new Error("Set mode to propose or apply.");
        const evidence = normalizeSkillEvidence(args.evidence, [userPrompt, conversationText].join("\n"));
        await feedbackReview.assertProposal(entry.name, evidence);
        const self = snapshot.find((bot) => bot.id === requestedByBotId);
        const proposal = await skillEditor.propose({
          entry,
          edits,
          summary: args.summary,
          rationale: args.rationale,
          evidence,
          source: { runId, botId: currentConversationId || requestedByBotId, botName: self?.name || "" },
        });
        onMutation({ type: "skill_proposal_created", proposal });
        return {
          text: JSON.stringify({
            status: "pending_user_review",
            proposal: { id: proposal.id, skill: entry.name, summary: proposal.summary, refined: Boolean(proposal.refined) },
            message: "Outpost shows this change in the chat for the user to approve. Tell the user briefly what you proposed. Do not say the skill was updated.",
          }, null, 2),
          activity: activity("Proposed skill update", entry.name),
        };
      }

      if (name === "create_skill" || name === "create_plugin") {
        const creatingSkill = name === "create_skill";
        if (creatingSkill ? !pluginAuthor?.saveSkill : !pluginAuthor?.savePlugin) {
          throw new Error(`${creatingSkill ? "Skill" : "Plugin"} authoring is unavailable in this runtime.`);
        }
        const replace = args.replace === true;
        const requestedName = String(args.name || "").trim();
        const catalogHit = findSkillEntry(skills, requestedName);
        const updatingSkill = creatingSkill && replace && catalogHit && pluginAuthor.ownsSkill?.(catalogHit);
        if (isSharedWorkspaceProcedureRequest(userPrompt) && !updatingSkill) {
          throw new Error("New shared workspace procedures change only through an evidence-backed proposal after this run. Existing user-authored skills can be updated with replace=true.");
        }
        if (creatingSkill && replace && !catalogHit) {
          throw new Error("That skill was not found. Call list_teammates to choose an existing skill before updating it.");
        }
        if (creatingSkill && catalogHit) {
          if (!pluginAuthor.ownsSkill?.(catalogHit)) {
            throw new Error(`A skill named “${catalogHit.name}” already exists in the catalog and cannot be replaced from chat.`);
          }
          if (!replace) throw new Error(`A skill named “${catalogHit.name}” already exists. Pass replace=true to rewrite it.`);
        }
        const saved = creatingSkill
          ? await pluginAuthor.saveSkill({ ...args, ...(catalogHit ? { name: catalogHit.name, always_apply: args.always_apply ?? catalogHit.alwaysApply } : {}) }, { replace, existingSkill: catalogHit || null })
          : await pluginAuthor.savePlugin(args, { replace });
        for (const entry of saved.skills || []) {
          const index = skills.findIndex((item) => item.id === entry.id || item.name === entry.name);
          if (index >= 0) skills[index] = entry;
          else skills.push(entry);
        }
        onMutation({
          type: creatingSkill ? (saved.replaced ? "skill_updated" : "skill_created") : "plugin_created",
          name: saved.name,
          description: saved.description,
          root: saved.root || null,
          replaced: Boolean(saved.replaced),
          skills: saved.skills || [],
          ...(creatingSkill ? { changes: saved.changes || null } : {}),
        });
        return {
          text: JSON.stringify({
            [creatingSkill && saved.replaced ? "updated" : "created"]: {
              kind: saved.kind,
              name: saved.name,
              description: saved.description,
              replaced: Boolean(saved.replaced),
              skills: (saved.skills || []).map((item) => ({ id: item.id, name: item.name })),
            },
            message: creatingSkill
              ? `“${saved.name}” is now a workspace skill. Teammates that allow every skill can use it. Teammates with an explicit allowlist need update_teammate allowed_skills.`
              : `“${saved.name}” is now a workspace plugin. Do not add MCP or secrets to it. Use request_mcp for connectors.`,
          }, null, 2),
          activity: activity(creatingSkill ? (saved.replaced ? "Updated skill" : "Created skill") : "Created plugin", saved.name),
        };
      }

      if (name === "delete_skill") {
        if (!pluginAuthor?.ownsSkill) {
          throw new Error("Skill deletion is unavailable in this runtime.");
        }
        const requestedName = String(args.name || "").trim();
        const catalogHit = findSkillEntry(skills, requestedName);
        if (!catalogHit) {
          throw new Error(`No skill named “${requestedName || "that skill"}” exists in the current catalog.`);
        }
        if (!pluginAuthor.ownsSkill(catalogHit)) {
          throw new Error(`“${catalogHit.name}” is not a user-authored Outpost skill. System, bundled, plugin, and .agents skills cannot be deleted.`);
        }
        const requestedBy = String(requestedByBotId || "").trim();
        onMutation({
          type: "skill_delete_requested",
          skillId: catalogHit.workspaceSkillId,
          catalogId: catalogHit.id,
          providerId: catalogHit.providerId,
          revision: catalogHit.file?.revision || null,
          name: catalogHit.name,
          requestedByBotId: requestedBy || null,
        });
        return {
          text: JSON.stringify({
            pending_confirmation: true,
            skill_delete_requested: {
              skill_id: catalogHit.workspaceSkillId,
              catalog_id: catalogHit.id,
              provider_id: catalogHit.providerId,
              revision: catalogHit.file?.revision || null,
              name: catalogHit.name,
              requested_by_bot_id: requestedBy || null,
            },
            message: `Deletion of “${catalogHit.name}” was requested. The user must approve it in this chat before the skill is removed. Do not assume it was deleted.`,
          }, null, 2),
          activity: activity("Requested skill delete", catalogHit.name),
        };
      }

      if (name === "request_mcp" || name === "update_mcp") {
        const request = name === "update_mcp"
          ? normalizeUpdateMcp(args, connectors)
          : normalizeRequestMcp(args, connectors, { searchProvider });
        onMutation({ type: "mcp_requested", ...request });
        const updating = request.mode === "update";
        return {
          text: JSON.stringify({
            pending_confirmation: true,
            mcp_requested: {
              mcp_id: request.mcpId,
              name: request.displayName,
              found: request.found,
              needs_url: request.needsUrl,
              needs_command: request.needsCommand,
              needs_api_key: request.needsApiKey,
              needs_oauth: request.needsOauth,
              mode: request.mode || "add",
              url: request.url || "",
              transport: request.transport || "",
              command: request.command || "",
              args: request.args || [],
              cwd: request.cwd || "",
            },
            message: updating
              ? `Updating “${request.displayName}” is waiting for the user in this chat. Do not assume the URL changed.`
              : request.found
                ? `Adding “${request.displayName}” is waiting for the user in this chat. Do not assume it was added.`
                : `“${request.displayName}” is not installed yet. Outpost will ask the user to add it in this chat. Do not assume it was added.`,
          }, null, 2),
          activity: activity(updating ? "Requested connector update" : "Requested connector", request.displayName),
        };
      }

      if (name === "list_canvases") {
        const owner = String(args.teammate_id || args.teammate_name || "").trim()
          ? findTeammate(snapshot, args)
          : null;
        const scope = String(args.scope || "").trim().toLowerCase() === "all" ? "all" : "chat";
        const conversation = String(args.conversation_id || owner?.id || (scope === "all" ? "" : currentConversationId)).trim();
        const publications = await publicationsByCanvas();
        const listed = filterCanvasRecords(canvasStore, {
          query: args.query,
          kind: String(args.kind || "").trim().toLowerCase(),
          conversationId: conversation,
        }).filter((record) => !args.shape || record.canvas?.shape === args.shape);
        const shown = listed.map((record) => {
          const fileId = record.canvas?.kind === "canvas" ? record.canvas.file?.id : "";
          return {
            ...summarizeWorkspaceCanvas(record),
            ...(record.canvas?.shape ? { shape: record.canvas.shape } : {}),
            ...(record.canvas?.question ? { question: record.canvas.question } : {}),
            ...(fileId ? publicationFields(publications[fileId]) : {}),
          };
        });
        return {
          text: JSON.stringify({
            scope: conversation ? "chat" : "all",
            conversation_id: conversation || null,
            canvases: shown,
            note: shown.length
              ? "Use get_canvas with id or canvas_id to read the full payload. Then present_canvas with that canvas_id to replace the card."
              : conversation
                ? "No canvases in this chat. Pass scope=all to search the workspace."
                : "No canvases in this workspace yet.",
          }, null, 2),
          activity: activity("Listed canvases", `${shown.length} found`),
        };
      }

      if (name === "get_canvas") {
        const record = findCanvasRecord(args.id);
        let canvas = record.canvas;
        if (canvas?.kind === "canvas" && canvas.file?.id && canvasManager?.source) {
          canvas = { ...canvas, canvas_source: await canvasManager.source(canvas.file.id) };
          const data = canvasManager.data ? await canvasManager.data(canvas.file.id).catch(() => null) : null;
          if (data && Object.keys(data.datasets).length) canvas = { ...canvas, datasets: data.datasets };
          if (data?.sources?.length) canvas = { ...canvas, data_sources: data.sources };
          const edits = canvasManager.state ? boardEditsFromState(await canvasManager.state(canvas.file.id).catch(() => ({}))) : [];
          if (edits.length) {
            canvas = {
              ...canvas,
              user_edits: {
                note: "The user edited these boards in the canvas. Treat the changes as their instructions: update the plan or data to match, then present again with the same id. Rebuilding keeps their edits only if the board ids stay the same.",
                boards: edits,
              },
            };
          }
          const markup = canvasManager.markup ? await canvasManager.markup(canvas.file.id).catch(() => null) : null;
          const marks = describeMarkup(markup);
          if (marks.length) {
            canvas = {
              ...canvas,
              user_markup: {
                note: `The user drew these marks over the canvas. Boxes and points are in pixels from the top left of the canvas rendered ${markup.width ? `${markup.width} px wide` : "at the pane width"}. Rebuilding the canvas starts a clean version; the marked one stays viewable.`,
                marks,
              },
            };
          }
        }
        const publication = canvas?.kind === "canvas" && canvas.file?.id
          ? publicationFields((await publicationsByCanvas())[canvas.file.id])
          : {};
        return {
          text: JSON.stringify({
            found: true,
            id: record.id || null,
            canvas_id: record.canvas_id || record.canvas?.id || null,
            conversation_id: record.conversation_id || null,
            conversation_name: record.conversation_name || null,
            ...publication,
            canvas,
            message: record.canvas_id || record.canvas?.id
              ? `Call present_canvas with id “${record.canvas_id || record.canvas.id}” to replace this card.`
              : "This card has no stable id. Pass a new id on present_canvas if you want to replace it later.",
          }, null, 2),
          activity: activity("Read canvas", record.title || record.canvas?.title || "Canvas"),
        };
      }

      if (name === "present_canvas") {
        if (!String(args.canvas_source ?? args.canvasSource ?? "").trim()) {
          throw new Error("Include canvas_source with the complete TSX canvas.");
        }
        const requested = normalizePresentCanvas(args);
        if (!requested.question) throw new Error("Include question: the one question this canvas answers for the reader.");
        if (!CANVAS_SHAPES.includes(requested.shape)) throw new Error(`Include shape, one of ${CANVAS_SHAPES.join(", ")}. Pick the one that matches the question.`);
        if (!canvasManager?.save) throw new Error("Outpost Canvas compilation is unavailable in this runtime.");
        const canvasId = requested.id || `canvas-${randomCanvasId()}`;
        const matchingRecord = canvasStore.find((record) => {
          const conversation = record.conversation_id || record.conversationId || "";
          const stableId = record.canvas_id || record.canvasId || record.canvas?.id || "";
          return conversation === currentConversationId && stableId === canvasId;
        });
        const conflictingRecord = canvasStore.some((record) => {
          const conversation = record.conversation_id || record.conversationId || "";
          const stableId = record.canvas_id || record.canvasId || record.canvas?.id || "";
          return conversation !== currentConversationId && stableId === canvasId;
        });
        const canvasStorageId = matchingRecord?.canvas?.file?.id || (conflictingRecord ? `canvas-${randomCanvasId()}` : canvasId);
        const { warnings = [], screenshots = [], renderCheck = null, ...file } = await canvasManager.save({
          id: canvasStorageId,
          title: requested.title,
          source: requested.canvasSource,
          datasets: args.datasets,
          dataSources: args.data_sources ?? args.dataSources,
          question: requested.question,
          shape: requested.shape,
        });
        const { canvasSource: _canvasSource, ...canvasFields } = requested;
        const canvas = { ...canvasFields, id: canvasId, kind: "canvas", file };
        onMutation({ type: "canvas_presented", canvas, replace: args.replace !== false });
        const owner = snapshot.find((bot) => bot.id === requestedByBotId);
        canvasStore = upsertWorkspaceCanvas(canvasStore, {
          id: `${currentConversationId || "chat"}:${canvas.id || `presented:${canvas.title}`}`,
          canvas_id: canvas.id || "",
          conversation_id: currentConversationId,
          conversation_name: owner?.name || "Chat",
          canvas,
        });
        const looked = screenshots.length
          ? ` The attached screenshot${screenshots.length === 1 ? " shows" : "s show"} the canvas at the ${renderCheck?.width || 440} px canvas pane width in the ${renderCheck?.theme || "dark"} theme, top to bottom. Look at ${screenshots.length === 1 ? "it" : "them"} before you reply. If anything is cramped, cut off, empty, misaligned, or hard to read, fix it and present again with the same id.`
          : "";
        return {
          ...(screenshots.length ? { imageDataUrls: screenshots } : {}),
          text: JSON.stringify({
            presented: true,
            id: canvas.id || null,
            title: canvas.title,
            kind: canvas.kind,
            ...(warnings.length ? { warnings } : {}),
            message: warnings.length
              ? `“${canvas.title}” is now a card in this chat, but Outpost found ${warnings.length} canvas issue${warnings.length === 1 ? "" : "s"}. Fix the warnings and call present_canvas again with id “${canvas.id}”.${looked} Do not repeat the full table or chart in chat.`
              : canvas.id
              ? `“${canvas.title}” is now a card in this chat. Call present_canvas again with id “${canvas.id}” to replace it. Use get_canvas to reread it.${looked} Do not repeat the full table or chart in chat.`
              : `“${canvas.title}” is now a card in this chat. The user opens it in the side panel. Pass a stable id next time if you may need to replace it.${looked}`,
          }, null, 2),
          activity: activity("Presented canvas", canvas.title),
        };
      }

      if (name === "add_canvas_to_project") {
        const { fileId, title } = publishableCanvas(args.id);
        const project = findProject(args.project);
        const publisher = requirePublisher();
        if (!publisher.placeInProject) throw new Error("Adding to a Project is unavailable in this runtime.");
        const { placement } = await publisher.placeInProject(project.id, fileId, { title });
        onMutation({ type: "canvas_placement_changed", fileId, placement });
        return {
          text: JSON.stringify({
            added: true,
            title,
            project: { id: project.id, name: project.name },
            message: `“${title}” is now in ${project.name || "the Project"}.`,
          }, null, 2),
          activity: activity("Added canvas to Project", project.name || title),
        };
      }

      if (name === "delete_canvas") {
        const record = findCanvasRecord(args.id);
        const title = record.title || record.canvas?.title || "Canvas";
        const canvasId = String(record.canvas_id || record.canvas?.id || "").trim();
        const fileId = record.canvas?.kind === "canvas" ? String(record.canvas.file?.id || "").trim() : "";
        let result = { unpublished: false, archived: [], warnings: [] };
        if (fileId) {
          if (!canvasPublisher?.remove) throw new Error("Deleting canvases is unavailable in this runtime.");
          result = await canvasPublisher.remove({ fileId, canvasId });
        }
        const conversationId = String(record.conversation_id || record.conversationId || "").trim();
        onMutation({ type: "canvas_deleted", conversationId, messageId: record.id || "", canvasId, fileId, archived: result.archived });
        canvasStore = canvasStore.filter((item) => item !== record);
        const archivedTitles = result.archived.map((document) => document.title).filter(Boolean);
        return {
          text: JSON.stringify({
            deleted: true,
            title,
            unpublished: result.unpublished,
            archived_documents: result.archived,
            ...(result.warnings.length ? { warnings: result.warnings } : {}),
            message: [
              `“${title}” is deleted and its card is gone from ${record.conversation_name || "its chat"}.`,
              result.unpublished ? "Its public link is down." : "",
              archivedTitles.length ? `Archived from Projects: ${archivedTitles.join(", ")}. They can be restored.` : "No Project Documents pointed at it.",
              result.warnings.length ? "Tell the user about the warnings." : "",
            ].filter(Boolean).join(" "),
          }, null, 2),
          activity: activity("Deleted canvas", title),
        };
      }

      if (name === "ask_user") {
        const prompt = normalizeAskUserRequest(args);
        if (askedUser) {
          return {
            text: JSON.stringify({
              pending_answer: true,
              message: "A question is already waiting for the user. Wait for their answer before asking another.",
            }, null, 2),
            activity: activity("Asked the user", "Already waiting"),
          };
        }
        askedUser = true;
        onMutation({
          type: "choice_requested",
          question: prompt.question,
          choices: prompt.choices,
          allowCustom: prompt.allowCustom,
        });
        return {
          text: JSON.stringify({
            pending_answer: true,
            question: prompt.question,
            choices: prompt.choices,
            allow_custom: prompt.allowCustom,
            message: "The question is now waiting in this chat. Do not assume an answer. Stop and wait for the user to choose.",
          }, null, 2),
          activity: activity("Asked the user", prompt.question.slice(0, 80)),
        };
      }

      throw new Error(`Connected tool “${name}” is unavailable.`);
    },
  };
}
