---
name: outpost-skill-authoring
description: Save, revise, or archive Outpost workspace skills and local plugins with create_skill, edit_skill, delete_skill, and create_plugin. Load before writing or changing any skill or plugin.
---

# Outpost skill authoring

Skills are reusable product or tool operating knowledge. Workspace skills live in Outpost's local database on this Mac, so change them only with the tools below. Skills in the user's own plugins under `~/.outpost/plugins` are local files that Outpost edits in place. Bundled, `.agents`, and other clients' skills are read-only.

## edit_skill

Use it to change part of an existing skill, in the thread where the change came up. Never hand a skill change to another thread.

- Read the current skill first (`load_skill`, or its SKILL.md). Send small edits: `old_text` copied exactly from the skill, including line breaks, matching one place; `new_text` with the fix. Leave frontmatter and unrelated instructions alone.
- `mode=apply` saves immediately. Use it only when the user explicitly asked to change the skill. Confirm only after the tool succeeds; Outpost shows a Skill updated notice with the diff.
- `mode=propose` stages the change for the user to approve in this chat. Before drafting edits, call `review_skill_feedback`. Only its `eligible` result permits a proposal for that exact skill with the same quoted evidence. Corrections and words such as "always" or "next time" do not by themselves justify an update. Say briefly what you proposed; never say it was saved.
- A later correction to the same skill stacks onto the pending proposal, so keep proposing in the same thread instead of starting over.
- Skip one-off instructions that only apply to the current task, guesses, personal facts, and secrets.

### Keep inferred lessons within the skill's scope

Before drafting an inferred edit, read the skill's current description, triggers, and full instructions. A skill being loaded or used is not evidence that it owns every lesson from the task. Ordinary questions, thanks, and task adjustments need no learning review.

Call `review_skill_feedback` to classify the original feedback as `task`, `project`, `reusable`, or `unclear`, and the target as `general` or `specific`. Quote an exact existing instruction in `section` and explain in `applicability` why the lesson fits the skill's other tasks. At least one evidence quote must come from the current user request.

- A lasting project decision stays project-specific even when it says "always" or "never". Removing its project name does not make it a supported general rule.
- Project feedback can fit an existing specific skill that owns that project or procedure. It cannot update a general skill.
- Task-only, unclear, already-covered, or out-of-scope feedback needs no skill change. Record it with `fits_skill=false`, using `skill_scope=none` and no name when no skill fits. The resulting `no_update` is final for this run and prevents the fallback reviewer from trying again. Continue the task without announcing an unnecessary skill proposal.
- For example, "never ask Northwind users their team size" cannot update general `conversion-loop`. Equal-time signup-cohort comparisons can be a reusable analytical lesson. An approved visual style may belong in the existing Northwind image-ad skill.

- Identify the instruction or section the lesson improves. Explain that fit in the proposal rationale.
- Keep the same purpose and level of generality. Do not broaden the description or add a specialized workflow to make a lesson fit.
- For a general skill, extract only a general rule the conversation supports. It must be useful for the skill's other tasks without project names, vendor rules, fixture lists, local paths, or project-specific commands.
- For example, do not add a scraper cost-optimization completion checklist to `performance-optimization`. If the evidence supports it, a rule to verify equivalent behavior before claiming performance gains can fit. Scraper-specific checks belong in an existing scraper skill or repository guidance, not in the general skill.
- If another existing skill owns the procedure, read it before proposing there. If no skill fits, skip the proposal. Do not manufacture a new skill just to retain the detail. A new skill needs an independently useful, evidence-backed reusable procedure.
- Passing tests, finishing a task, or having a pending proposal does not by itself justify a lesson. Check scope again when refining a pending draft. When the fit is unclear, make no proposal.

Explicit requests to change a named skill still use `mode=apply`. Change only what the user requested, not other lessons inferred from the task.

## create_skill

- A new skill needs a lowercase hyphenated `name`, a third-person `description` that says what it does and when to use it, and the full `instructions`.
- Do not only draft the skill in chat. Save it.
- `replace=true` rewrites an existing Outpost workspace skill in full. Prefer `edit_skill` for anything smaller. Preserve unrelated content and `always_apply`.
- Only set `always_apply` when the skill must load on every run.
- Report success only after the tool confirms the save.

## delete_skill

- Requests archival of a user-authored Outpost workspace skill. Outpost archives it only after the user confirms in chat.
- Never use it for bundled, system, plugin, or `.agents` skills, and never claim the skill was archived before approval.

## create_plugin

- Saves an Agent Plugins 1.0 package into `~/.outpost/plugins` with `plugin.json` and one or more skills.
- Use it only for local product or tool operating knowledge, never to bypass shared-procedure review.
- Do not add MCP servers or secrets to a created plugin; use `request_mcp` for connectors.
- Do not send the user to Plugins to add a skill you can write.
- Outpost picks up a new plugin automatically. Do not call `update_teammate` to grant skill access.

## Learning

When the run agent has not saved, proposed, or deliberately recorded `no_update`, Outpost's post-run reviewer may assess high-signal feedback. Skill use alone never triggers it. The reviewer uses the same `review_skill_feedback` scope gate before drafting a proposal. The skills the run used are candidates to read, not automatic destinations. Either way, the proposal appears in the thread where the lesson came up, and the user approves it there.
