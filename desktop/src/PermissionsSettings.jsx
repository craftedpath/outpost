import { useEffect, useMemo, useState } from "react";
import { CaretRight, Check, HandPalm, Prohibit, ShieldCheck, ShieldWarning, Warning, X } from "@phosphor-icons/react";
import { Button } from "./Button";
import { CustomSelect } from "./CustomSelect";
import { Input } from "./Input";
import { MotionToggle } from "./Motion";
import { SettingsGroupHeading } from "./SettingsLayout";
import { mcpToolCatalog } from "./browserAiProviderClient";
import { groupGrants, groupServerTools, permissionActions, permissionReviewer, serverToolSummary, serversWithTools } from "./permissionSettings";
import { normalizeToolGrants, removeToolGrant } from "./toolPermissionView";
import { TOOL_MODE_FULL, TOOL_MODE_REQUEST, TOOL_MODE_REVIEW, normalizeToolMode } from "./toolMode";
import {
  DECISION_ALLOW,
  DECISION_ASK,
  DECISION_DENY,
  EFFECT,
  POLICY_FLOORS,
  PROFILE_FOLDER,
  RULE_DECISION_DEFAULT,
  RULE_DECISION_OPTIONS,
  modeDecisions,
  normalizeToolRules,
  ruleDecision,
  setToolRule,
} from "./toolPolicyTable";



export const APPROVAL_MODE_OPTIONS = [
  { value: TOOL_MODE_REQUEST, Icon: HandPalm, label: "Ask for approval", description: "Asks before edits, shell commands, and internet use." },
  { value: TOOL_MODE_REVIEW, Icon: ShieldCheck, label: "Approve for me", description: "A reviewer approves routine actions and asks you when it is unsure." },
  { value: TOOL_MODE_FULL, Icon: ShieldWarning, label: "Full access", description: "Runs without asking, except browser downloads and bringing the browser forward." },
];

const DECISION_WORDS = {
  [DECISION_ALLOW]: "allows",
  [DECISION_ASK]: "asks",
  [DECISION_DENY]: "blocks",
};

const DECISIONS = RULE_DECISION_OPTIONS.filter((option) => option.value !== RULE_DECISION_DEFAULT).map(({ value, label }) => ({ value, label }));

function RuleSelect({ label, value, fallback, onChange }) {
  return (
    <span className={`tool-rule-select${value !== RULE_DECISION_DEFAULT ? " is-set" : ""}`}>
      <CustomSelect label={label} variant="plain" value={value} options={[{ value: RULE_DECISION_DEFAULT, label: fallback }, ...DECISIONS]} onChange={onChange} />
    </span>
  );
}

function ConnectedServer({ server, rules, mode, open, onToggle, onSave }) {
  const serverRule = ruleDecision(rules, "server", server.id);
  const tools = server.tools || [];
  const summary = tools.length
    ? serverToolSummary(tools, { mode, serverRule })
    : [server.sourceLabel, "Its tools appear here after a chat uses it"].filter(Boolean).join(" · ");
  return (
    <div className={`tool-rule-server${open ? " is-open" : ""}`}>
      <div className="tool-rule-row">
        <button type="button" className="tool-rule-server__toggle" aria-expanded={tools.length ? open : undefined} disabled={!tools.length} onClick={onToggle}>
          <CaretRight size={14} aria-hidden="true" />
          <span className="tool-rule-row__copy"><strong>{server.name}</strong><small>{summary}</small></span>
        </button>
        <RuleSelect label={`Rule for ${server.name}`} value={serverRule} fallback="Per tool" onChange={(decision) => onSave(setToolRule(rules, "server", server.id, decision, server.name))} />
      </div>
      {open && tools.length ? (
        <div className="tool-rule-server__tools">
          {groupServerTools(tools).map((group) => (
            <div key={group.id} className="tool-rule-server__group">
              <h3>{group.title}</h3>
              {group.tools.map((tool) => {
                const fallback = serverRule !== RULE_DECISION_DEFAULT ? serverRule : modeDecisions(PROFILE_FOLDER, tool.effect)[mode];
                return (
                  <div key={tool.name} className="tool-rule-server__tool">
                    <span>{tool.title || tool.name}{tool.canDelete ? <small>Can also delete</small> : null}</span>
                    <RuleSelect label={`Rule for ${tool.title || tool.name}`} value={ruleDecision(rules, "tool", tool.name)} fallback={`Default (${DECISION_WORDS[fallback]})`} onChange={(decision) => onSave(setToolRule(rules, "tool", tool.name, decision))} />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Settings > Permissions. Every control edits `preferences.toolMode`,
 * `shellSandbox`, `toolRules`, or `toolGrants`; the defaults shown come from
 * the same table the main process enforces. Connected tools list each
 * server's tools from the catalog runs save.
 *
 * @param {{preferences: object, onPreferenceChange: Function, mcpServers?: {id: string, name: string, sourceLabel?: string}[], aiConnection?: object, loadToolCatalog?: () => Promise<object>}} props
 */
export function PermissionsSettings({ preferences, onPreferenceChange, mcpServers = [], aiConnection = {}, loadToolCatalog = mcpToolCatalog }) {
  const [toolCatalog, setToolCatalog] = useState({});
  const [openServers, setOpenServers] = useState(() => new Set());
  const [addingPattern, setAddingPattern] = useState(false);
  const [toolPattern, setToolPattern] = useState("");
  const mode = normalizeToolMode(preferences.toolMode);
  const sandbox = preferences.shellSandbox === true;
  const rules = normalizeToolRules(preferences.toolRules);
  const grants = normalizeToolGrants(preferences.toolGrants);
  const reviewer = permissionReviewer(aiConnection);
  const servers = useMemo(() => serversWithTools(mcpServers, toolCatalog), [mcpServers, toolCatalog]);
  const knownTools = new Set(servers.flatMap((server) => (server.tools || []).map((tool) => tool.name)));
  const patternRules = rules.filter((rule) => rule.tool && !knownTools.has(rule.tool));
  const actions = permissionActions({ sandbox });
  const save = (next) => onPreferenceChange("toolRules", next);

  useEffect(() => {
    let active = true;
    Promise.resolve(loadToolCatalog?.()).then((catalog) => active && setToolCatalog(catalog || {}), () => {});
    return () => { active = false; };
  }, [loadToolCatalog]);

  function toggleServer(id) {
    setOpenServers((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function addToolRule(event) {
    event.preventDefault();
    const pattern = toolPattern.trim();
    if (!pattern) return;
    save(setToolRule(rules, "tool", pattern, DECISION_ASK));
    setToolPattern("");
    setAddingPattern(false);
  }

  return (
    <>
      <header><h1>Permissions</h1><p>Decide what Outpost does on its own and what waits for you.</p></header>

      <section className="tool-rule-section" aria-labelledby="permission-mode-title">
        <SettingsGroupHeading id="permission-mode-title">Approval mode</SettingsGroupHeading>
        <div className="tool-rule-modes" role="radiogroup" aria-labelledby="permission-mode-title">
          {APPROVAL_MODE_OPTIONS.map(({ value, Icon, label, description }) => (
            <button key={value} type="button" role="radio" aria-checked={mode === value} className={`tool-rule-mode${mode === value ? " is-selected" : ""}`} onClick={() => onPreferenceChange("toolMode", normalizeToolMode(value))}>
              <Icon size={18} aria-hidden="true" />
              <span><strong>{label}</strong><small>{description}</small></span>
              {mode === value ? <Check size={16} weight="bold" aria-hidden="true" /> : <span aria-hidden="true" />}
            </button>
          ))}
        </div>
        {mode === TOOL_MODE_REVIEW ? (
          reviewer ? (
            <p className="tool-rule-reviewer">Reviewer: <strong>{reviewer.model}</strong> on {reviewer.provider}. It sees your request and the action, never runs on your Claude Code plan, and asks you whenever it is unsure.</p>
          ) : (
            <p className="tool-rule-reviewer is-missing"><Warning size={16} aria-hidden="true" />No reviewer. Connect a model provider other than Claude Code in Models; until then Outpost asks you instead.</p>
          )
        ) : null}
        <p className="ai-model-settings__note">The same setting as the shield in the composer.</p>
      </section>

      <section className="tool-rule-section" aria-labelledby="permission-sandbox-title">
        <SettingsGroupHeading id="permission-sandbox-title">Shell sandbox</SettingsGroupHeading>
        <div className="tool-rule-list">
          <div className="tool-rule-row">
            <span className="tool-rule-row__copy is-wrapping"><strong>Sandbox shell commands</strong><small>Commands can write inside the working folder, temporary folders, and package caches. Outpost asks before one runs outside the sandbox.</small></span>
            <MotionToggle className={`toggle${sandbox ? " is-on" : ""}`} onClick={() => onPreferenceChange("shellSandbox", !sandbox)} aria-label="Toggle Sandbox shell commands" aria-pressed={sandbox}><span /></MotionToggle>
          </div>
        </div>
      </section>

      <section className="tool-rule-section" aria-labelledby="permission-actions-title">
        <SettingsGroupHeading id="permission-actions-title">Actions</SettingsGroupHeading>
        <div className="tool-rule-list">
          {actions.map((action) => (
            <div key={action.effect} className="tool-rule-row">
              <span className="tool-rule-row__copy"><strong>{action.title}</strong><small>{action.detail}</small></span>
              <RuleSelect
                label={`Rule for ${action.title}`}
                value={ruleDecision(rules, "effect", action.effect)}
                fallback={`Mode default (${DECISION_WORDS[modeDecisions(PROFILE_FOLDER, action.effect)[mode]]})`}
                onChange={(decision) => save(setToolRule(rules, "effect", action.effect, decision))}
              />
            </div>
          ))}
        </div>
      </section>

      <section className="tool-rule-section" aria-labelledby="permission-servers-title">
        <SettingsGroupHeading id="permission-servers-title">Connected tools</SettingsGroupHeading>
        {servers.length ? (
          <div className="tool-rule-list">
            {servers.map((server) => (
              <ConnectedServer
                key={server.id}
                server={server}
                rules={rules}
                mode={mode}
                open={openServers.has(server.id)}
                onToggle={() => toggleServer(server.id)}
                onSave={save}
              />
            ))}
          </div>
        ) : <p className="tool-rule-empty">Servers you connect in Plugins appear here. Until you set a rule, Outpost allows their read-only tools and asks before the ones that change something.</p>}
        {patternRules.length ? (
          <div className="tool-rule-list tool-rule-patterns">
            {patternRules.map((rule) => (
              <div key={rule.tool} className="tool-rule-row">
                <span className="tool-rule-row__copy"><strong className="is-mono">{rule.tool}</strong><small>Tool name pattern</small></span>
                <span className="tool-rule-row__control">
                  <RuleSelect label={`Rule for ${rule.tool}`} value={rule.decision} fallback="No rule" onChange={(decision) => save(setToolRule(rules, "tool", rule.tool, decision))} />
                  <button type="button" className="icon-button tool-rule-row__remove" onClick={() => save(setToolRule(rules, "tool", rule.tool, RULE_DECISION_DEFAULT))} aria-label={`Remove rule for ${rule.tool}`}><X size={14} /></button>
                </span>
              </div>
            ))}
          </div>
        ) : null}
        {addingPattern ? (
          <form className="tool-rule-add" onSubmit={addToolRule}>
            <Input kind="short" mono value={toolPattern} onChange={(event) => setToolPattern(event.target.value)} placeholder="mcp__github__delete_*" aria-label="Tool name or pattern" autoComplete="off" spellCheck={false} autoFocus />
            <Button variant="primary" type="submit" disabled={!toolPattern.trim()}>Add rule</Button>
          </form>
        ) : (
          <button type="button" className="tool-rule-link" onClick={() => setAddingPattern(true)}>Add a rule by tool name</button>
        )}
      </section>

      <section className="tool-rule-section" aria-labelledby="permission-grants-title">
        <SettingsGroupHeading
          id="permission-grants-title"
          action={grants.length ? <button type="button" className="tool-rule-link" onClick={() => onPreferenceChange("toolGrants", [])}>Remove all</button> : null}
        >Saved approvals</SettingsGroupHeading>
        {grants.length ? groupGrants(grants).map((group) => (
          <div key={group.id} className="tool-rule-grant-group">
            <h3>{group.title}</h3>
            <div className="tool-rule-list">
              {group.grants.map((grant) => (
                <div key={grant.key} className="tool-rule-row tool-rule-grant">
                  <span className="tool-rule-row__copy"><strong>{grant.label}</strong></span>
                  <button type="button" className="icon-button tool-rule-row__remove" onClick={() => onPreferenceChange("toolGrants", removeToolGrant(grants, grant.key))} aria-label={`Stop allowing ${grant.label}`}><X size={14} /></button>
                </div>
              ))}
            </div>
          </div>
        )) : <p className="tool-rule-empty">Nothing saved. Choose Always allow on a prompt to stop Outpost asking about that command, folder, or tool in every chat.</p>}
        <p className="ai-model-settings__note">Answers given with Allow for this chat are not listed; they end with the chat. Rules above win over saved approvals.</p>
      </section>

      <section className="tool-rule-section" aria-labelledby="permission-floors-title">
        <SettingsGroupHeading id="permission-floors-title">Always enforced</SettingsGroupHeading>
        <div className="tool-rule-list">
          {POLICY_FLOORS.map((floor) => {
            const Icon = floor.decision === DECISION_DENY ? Prohibit : HandPalm;
            return (
              <div key={floor.title} className="tool-rule-row tool-rule-row--floor">
                <span className="tool-rule-row__copy"><strong>{floor.title}</strong><small>{floor.detail}</small></span>
                <span className="tool-rule-row__floor"><Icon size={14} />{floor.decision === DECISION_DENY ? "Blocked" : "Asks"}</span>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
