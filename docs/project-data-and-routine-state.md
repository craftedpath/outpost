---
title: "Project data and routine state"
description: "How Outpost routines share rows, accept settings and resume work across runs."
date: 2026-12-18
status: proposed
---

# Project data and routine state

A user should be able to say "Track the creators we contact, skip anyone we've already approached and flag unanswered messages after seven days."
Outpost should set up the tracker once.
The user should be able to change seven days to ten, inspect any creator and see why Outpost skipped them.

**Decision.** Give each Project an optional Data tab backed by Core's existing configurable databases.
Give each routine typed settings and a private checkpoint for resuming work.
Keep scheduling in Desktop and store durable tracking data in Core.
A separate SQLite file per Project would require another way to share, authorize, back up and reconcile the same data.

## What belongs where

| Question | Home | Who changes it |
| --- | --- | --- |
| How long should we wait for a reply? | Routine setting, such as Follow-up delay in days | User or Outpost at the user's request |
| Who has replied? | Creators database in the Project | User, outreach routine and reply routine |
| Which inbox page did we finish? | Reply routine's checkpoint | That routine, or a user resetting progress |
| Why did we choose this audience? | Project memory | User and Outpost |
| What happened on Tuesday? | Run history and row activity | Outpost |

If two routines need the same value, put it in a shared row.
For example, both routines can read a campaign's follow-up delay.
Use settings for inputs unique to one routine.
Use the secret vault for credentials.
Keep instructions and agreements in Documents.

## First release

Ship the complete path on Desktop for signed-in workspaces.
Support manual and conversational setup, typed filters, row editing, deduplication, checkpoints, activity and recovery.
Routines without a Project can use settings and checkpoints.
They need a Project binding to use the new shared databases.

Defer cross-project sharing of these databases, a visual workflow builder, arbitrary SQL, bulk spreadsheet sync, iPhone editing and live canvas subscriptions.
A report routine can query rows and pass a snapshot to a private canvas.
Publishing remains a separate action.

### Example workflow

1. In a Project chat, the user asks Outpost to track creator outreach and replies.
2. Outpost checks the Project for a compatible database, creates Creators if missing and binds both routines to its ID.
   The setup summary lists the properties, the matching rule and the routines with write access.
   Setting up tracking grants no permission to send messages.
3. Outreach finds a new creator and inserts a row keyed by handle.
   The reply routine can now see the same row.
4. Before authorized outreach, the routine changes New to Sending with a revision check.
   After verifying delivery it saves Contacted, the time and the remote message ID.
5. The reply routine saves Replied and the reply time before advancing its inbox checkpoint.
   The follow-up query excludes Replied.
6. The user opens the creator, reads the activity and marks them Do not contact.
   Future runs honor that decision even if the creator appears in a new import.

## Desktop experience

### Project

Use the existing Project navigation and header.
Keep **New database** in the Project menu even when Data is hidden.
Show **Data** once the first active scoped database exists, including an empty one.
Leave existing Todos, Documents, Forms, Canvases and linked workspace databases where they are.

Selecting Data opens the last database viewed in that Project, or the first alphabetically.
A switcher lists database names and counts, with New database and Manage databases.
Show the current Project in the breadcrumb.
Never show a scoped database twice as both a linked space and a Data entry.

```text
Northwind / Data                    Creators ▾       New creator

Search creators…       Status = Contacted      Follow-up due ≤ Today

Creator          Handle          Status          Follow-up due
Studio A         @studio_a       Contacted       Dec 18
Studio B         @studio_b       Contacted       Dec 18
```

These rows are illustrative.
Use the Project's existing table styles and the database's singular and plural names.
Search matches titles, filters combine with AND, and clearing filters restores the built-in default view.
Keep filters temporary.
Render dates in the user's timezone and translate Today to an explicit boundary for the query.

- **Create.** Ask for singular and plural names, properties and an optional "Prevent duplicates by" property.
  Preview the matching rule with an example.
  Generate slugs and keys internally.
- **Edit.** Open a row in the existing modal on the list and follow its saved Layout.
  Keep drafts on errors.
  A duplicate offers Open existing creator.
  A stale edit shows changed fields and lets the user reapply their edits against the latest revision.
- **Activity.** Show time, actor, changed fields and originating routine with a link to the run when available.
  Keep the label if the local thread is gone.
- **Empty or unavailable.** Distinguish "No creators yet" with New creator, "No matches" with Clear filters, and "Couldn't load creators" with Retry.
  Disable writes while disconnected.
- **Archive.** Show affected routines before confirmation.
  Keep Restore in Manage databases, reachable from the Project menu even with no active databases.
  Return focus to the initiating control after closing a modal and announce save errors to assistive technology.

### Routine editor and run report

Add an optional **Data** section to the editor.

| Control | Behavior |
| --- | --- |
| Project databases | Select databases from the resolved Project and grant Read or Edit per database. Edit covers row writes only. |
| Settings | Show labeled inputs with units, defaults, limits and validation. A change applies on the next run. |
| Progress | Show last saved time, a readable summary and the run that saved it. Hide raw checkpoint data by default. |
| Reset progress | Show the impact, confirm and clear only this routine's checkpoint. Preserve settings, shared rows and run history. |
| Preview tracking | Run with read-only data tools and simulated changes. Suppress external writes and display proposed changes separately. |

Do not change the meaning of the existing Test run button.
Only offer Preview tracking when the runtime can block all writes, including shell, browser and connector actions.
Otherwise provide a read-only query preview without running the agent.

A run report should say, for example, "Added 5 creators. Skipped 2 duplicates. Saved progress through inbox page 3."
Link counts to affected rows.
For a partial failure, identify the last saved checkpoint and any row needing review.
A dispatched run is not proof of completed work.

## Core schema

Today Core groups related rows into Project modules and Desktop merges them with pinned spaces.
That supports existing workspace databases.
An empty Project-owned database needs a durable owner even before it has rows.
Use a generic owner reference on the database definition.
Do not add a Project-specific business table, a required relation on every row or a second local workspace store.

### Database ownership and uniqueness

| Storage | Proposed change | Constraint |
| --- | --- | --- |
| `object_types` | Nullable `scope_record_id` ULID referencing `workspace_records.id` | Index by organization and scope. Null preserves workspace-wide behavior. Restrict hard deletion of an owner with dependents. |
| `object_types` | Nullable `identity_property_id` ULID referencing `property_definitions.id` | Must belong to this database and be required text. Lock the choice once rows exist. |
| `property_definitions.config` | Optional `normalization` on the identity property | Allow `trim`, `casefold` or `handle`. Default to trim. |
| `workspace_records` | Nullable `identity_hash` CHAR(64) | Unique index on `(object_type_id, identity_hash)`. Null for databases without a matching rule. |
| `workspace_events.payload` | Add `origin`, `routine_id`, `routine_name`, `run_id`, `changed_keys` and resulting `revision` | Keep the authenticated actor. Omit routine fields for manual edits. Never log checkpoint bodies. |

Create foreign keys after all referenced tables exist.
Only the Project adapter resolves eligible owner rows in v1, using the live workspace definition.
Require matching organizations and active owners.
Keep the existing organization-wide slug uniqueness and generate distinct internal slugs even for identical names in separate Projects.
Serialize creation per owner and reject duplicate normalized plural names within that owner.
Force global navigation off for scoped databases.

Normalize on the server before every write, including manual, MCP, restore and import paths.
Trim surrounding whitespace, apply Unicode case folding for casefold and handle, and strip one leading @ for handle.
Reject empty identities and hash the normalized UTF-8 bytes with SHA-256.
Keep the original display value.
Archived rows reserve their identities.
Return a restore option instead of silently creating a replacement.
Use immutable provider IDs when available because handles can change.

### Routine data

Keep the existing Desktop routine ID as an opaque string.
Use Core for configuration, progress and temporary run access, separate from user-facing databases.
The scheduler still owns the prompt, schedule, enabled flag and run history.

| Storage | Fields and constraints |
| --- | --- |
| `routine_data_profiles` | ULID `id`, `organization_id`, `user_id`, string `routine_id`, nullable `scope_record_id`, JSON `setting_definitions`, JSON `settings`, JSON `bindings`, integer `revision` starting at 1, timestamps and soft deletion. Unique by organization, user and routine ID. |
| `routine_checkpoints` | `profile_id` as primary and foreign key, JSON object `state`, string `summary`, integer `revision`, nullable string `last_run_id`, `updated_at`. Create empty at revision 0 with the profile. |
| `routine_run_grants` | ULID `id`, `profile_id` foreign key, string `run_id`, integer `profile_revision`, JSON `bindings`, unique `token_hash`, `expires_at` and nullable `revoked_at`. Unique by profile and run ID. |

Each binding contains a database ID and access level.
Validate the owner and access on save and every use.
Definitions have a generated stable key, label, type, default and optional numeric bounds or select options.
Support text, integer, boolean and single select.
Reject unknown keys, nested settings and invalid values.
Limit settings and checkpoint state to 16 KiB each in serialized UTF-8.
Limit summaries to 200 characters.
Never store lists of processed IDs in a checkpoint when a database can hold them.

Rename, pause and schedule changes preserve progress.
A move within the same Project preserves bindings.
Changing Project or switching between unrelated unscoped folders requires confirmation, revokes old run access, clears bindings and resets progress.
Never copy rows across Projects.
Block dispatch on a mismatched scope until the move is reconciled.
Deleting a routine revokes access and soft-deletes its profile.
Archiving a Project or database blocks dependent runs until restored or rebound.
Never fall back to a global database with the same name.

## API contract

All paths below are relative to `/api/orbit/v2/workspace`.
Use Core's existing verified workspace authentication and rate limits.
Resolve organization and user from authentication.
Examples use short identifiers for readability.
The endpoints and fields below are proposals unless marked existing.

### Project and row operations

| Method and path | Behavior |
| --- | --- |
| Extend `GET /projects/{project}` | Add `scoped_databases` summaries with ID, names, active count and last update. Exclude their rows from eager module loading. |
| New `GET /projects/{project}/databases?include_archived=1` | Return active and archived summaries with archive time and dependent routine names for Manage databases. |
| Extend `POST /databases` | Accept `scope_record_id` and initial properties. Create definition, properties, matching rule and default view atomically. Return 201 with the generated schema. |
| Existing `GET /databases/{db}` | Return schema, extended with scope and matching rule. |
| New `POST /databases/{db}/records/query` | Search, typed filters and cursor pagination. Return `records` and nullable `next_cursor`. |
| Existing `POST /databases/{db}/records` | Create with title and data. Enforce the identity index. Return 201 or 409 with the existing row ID if authorized. |
| New `PATCH /databases/{db}/records/{row}` | Require `revision`. Merge only supplied data keys, validate the complete row, increment revision and write activity in the same transaction. Return 200 with the row. |
| Existing `PUT /databases/{db}/records/{row}` | Preserve full replacement semantics and revision checks. |
| New `POST /databases/{db}/archive` and `POST /databases/{db}/restore` | Soft archive or restore a scoped database as a unit. Keep individual row archive flags. Return the updated summary. |

Example database creation request for `POST /databases`.

```json
{
  "scope_record_id": "projectA",
  "name": "Creator",
  "plural_name": "Creators",
  "properties": [
    {"name": "Handle", "type": "text", "required": true, "identity": true, "normalization": "handle"},
    {"name": "Status", "type": "select", "required": true, "options": ["New", "Sending", "Contacted", "Replied", "Do not contact", "Needs review"]},
    {"name": "Contacted at", "type": "datetime"},
    {"name": "Follow-up due", "type": "datetime"},
    {"name": "Replied at", "type": "datetime"},
    {"name": "Message ID", "type": "text"}
  ]
}
```

Read generated keys from the returned schema.
For this example, a due query uses the following request.

```json
{
  "filters": [
    {"key": "status", "operator": "equals", "value": "Contacted"},
    {"key": "follow_up_due", "operator": "lt", "value": "2026-12-19T05:00:00Z"}
  ],
  "limit": 50,
  "cursor": null
}
```

Support equals, in, empty, not_empty and ordered comparisons lt, lte, gt and gte for numbers and dates.
Reject unsupported operator/type pairs.
Order by immutable row ID ascending, default to 50 and cap at 100.
Bind opaque cursors to database, scope and query.
Exclude archived rows by default.
A page cursor is for traversal of that query only.
Store a source watermark or provider cursor for resuming an external feed.

To claim a New row, first verify its current status and then send this PATCH.

```json
{"revision": 4, "data": {"status": "Sending"}}
```

Only one caller can advance revision 4.
An omitted property stays unchanged and explicit null clears an optional value.
Return `409 stale_revision` with the current revision on a race.
Reload and reassess eligibility before retrying.
Never overwrite a newer reply or opt-out.

### Routine endpoints

Use `/routines/{routine}/data` as the base for the following operations.

| Method and suffix | Request and response |
| --- | --- |
| GET at base | Return profile, effective settings and checkpoint summary. Return 404 if unconfigured. |
| PUT at base | Create with `revision: 0` or replace configuration using its current revision. Return profile and new revision. Leave checkpoint untouched unless explicitly resetting on a move. |
| POST `/runs` | Desktop registers the run ID and resolved scope against the profile revision. Return a short-lived run credential and frozen settings. |
| POST `/runs/{run}/renew` and DELETE `/runs/{run}` | Rotate an active credential or revoke it on completion. Never renew a revoked or expired grant. |
| GET `/checkpoint` | Return state, revision, summary, last run ID and update time. |
| PUT `/checkpoint` | Replace the entire state with a revision check and active run credential. Return the new checkpoint. |
| POST `/checkpoint/reset` | Editor only. Require current checkpoint revision, revoke outstanding runs and clear state while increasing the revision. |
| DELETE at base | Editor only. Require profile revision, revoke runs and archive profile and checkpoint together. |

The host sends the run credential alongside the authenticated workspace request for all run operations.
Lock the profile when registering, revoking or validating a grant for a write so reset and rebind cannot race a stale save.
Revoke grants on binding changes.
For a scope change require `reset_progress: true` and the latest `checkpoint_revision` in the profile PUT, then reset and rebind atomically.
Settings-only edits leave existing grants and their frozen settings intact.

Example profile creation and a later checkpoint write.

```json
{
  "revision": 0,
  "scope_record_id": "projectA",
  "setting_definitions": [
    {"key": "delay_days", "label": "Follow-up delay in days", "type": "integer", "default": 7, "min": 1, "max": 90}
  ],
  "settings": {"delay_days": 7},
  "bindings": [{"database_id": "creatorsA", "access": "edit"}]
}
```

```json
{
  "revision": 3,
  "state": {"inbox_cursor": "page-4"},
  "summary": "Processed inbox through page 3"
}
```

A successful write returns the saved values plus server metadata.

```json
{
  "revision": 4,
  "state": {"inbox_cursor": "page-4"},
  "summary": "Processed inbox through page 3",
  "last_run_id": "runA",
  "updated_at": "2026-12-18T15:08:00Z"
}
```

### Agent tools and access

Extend `outpost-describe-workspace` to expose authorized scope and matching metadata.
Extend `outpost-configure-workspace` with scoped creation and initial properties.
Extend `outpost-query-records` with the same filters and cursor contract.
Add `action=patch` to `outpost-records` with `expected_revision` mapped to HTTP `revision`.
Keep `action=update` as replacement.
Use the same validators and write actions for HTTP and MCP.

Expose setup through `create_routine` and `update_routine` with an optional `data_profile`.
In a configured run expose `routine_data_read()` and `routine_checkpoint_save(revision, state, summary)`.
Resolve IDs from the runtime, never from model text.
Read only the bound definitions, settings and current checkpoint on demand.
Keep unrelated rows out of prompts.

- The trusted Desktop host registers the run and holds its credential outside agent context.
  Store a hashed credential with profile, run ID, allowed bindings, expiry and revocation in Core.
  Expire after one hour or on run completion, whichever comes first.
  Renew only through the host while the same run is active.
- Apply the intersection of live user permissions, Project scope and run bindings to all scoped reads and writes, including generic tools, direct ID access, exports and relation lookups.
  Do not expose unrestricted workspace credentials or configuration tools to bypass the run grant.
  A scheduled run cannot expand its own access.
- Exclude scoped databases from global pickers, unrelated Project results, public links and form destinations.
  Reject cross-scope relations and publication in v1.
  Hiding navigation alone grants no isolation.
- Return 401 for expired credentials, 403 for forbidden operations, 404 for invisible resources, 409 for duplicate identities or revision conflicts, 422 for validation errors and 429 with Retry-After for throttling.
  Use a stable error code, readable message and field errors where relevant.

## Failure and recovery rules

Save source progress only after every row in the completed batch is durable.
If a write fails, leave progress at the last completed batch.
On replay, resolve a duplicate by reading the existing row and comparing source IDs before applying any change.
If checkpoint revisions conflict, stop and reload the latest state.
Never guess which opaque cursor is farther ahead.

A database claim prevents two runs from claiming the same revision.
It cannot guarantee exactly-once delivery to another service.
Use a stable provider idempotency key when supported.
If Outpost crashes after sending but before saving confirmation, reconcile Sending against provider history.
If the outcome is unknown, mark Needs review and skip automatic retries.
A user can resolve the row after checking the provider.
Recheck opt-outs immediately before sending.

If Core is unreachable, stop configured work before external actions.
Do not interpret a timeout as an empty tracker.
Existing routines without a profile continue unchanged.

## Delivery and acceptance

1. **Core.** Add nullable scope and identity fields, execution metadata, policies, HTTP and MCP support.
   Existing databases retain null scope and unchanged behavior.
2. **Desktop.** Add Project Data, the editor section, run registration, checkpoint tools and activity links.
   Detect server support before offering setup.
   On a failed profile save, keep the routine disabled until setup succeeds.
3. **Pilot.** Use synthetic creators and a fake inbox with two routines.
   Before any real tracker migration, preview column mapping, normalized duplicates, excluded sensitive columns and row counts.
   Switch both routines together only after verification and explicit approval.
   Keep original files untouched and avoid dual writes.

| Acceptance test | Required result |
| --- | --- |
| Create Creators in two Projects, leave one empty and restart | Both remain discoverable only in their own Project. The same handle can exist once in each. |
| Insert @Studio_A and studio_a concurrently | One insert succeeds. The other points to the existing creator. Archiving does not bypass uniqueness. |
| Run outreach twice while replies edit the same creator | One claim succeeds. A stale patch cannot erase a reply, notes or an opt-out. |
| Fail after saving rows but before saving progress | Replay creates no duplicate rows and skips verified sends. An ambiguous send requires review. |
| Reset progress during a run | The stale run cannot advance the checkpoint. Shared rows and settings survive. |
| Change delay from seven to ten days | The next run computes new due dates using ten days. Existing due dates stay unchanged unless explicitly recalculated. |
| Move, unlink or archive the Project | Old access stops. No run reads or writes another Project by name. |
| Try an unbound database via MCP, HTTP, relation search and publication | Each path denies access without exposing row contents. |
| Open a Project with 10,000 creators | Project detail contains summaries only. Opening Data requests one page. |
| Upgrade with existing routines and linked databases | No automatic migration, extra Data tab, changed schedule or duplicate space. |

### Implementation references

- [Project navigation and pinned spaces](../desktop/src/projectSpaces.js)
- [Project tables and row modals](../desktop/src/WorkspaceProviderViews.jsx)
- [Routine editor](../desktop/src/RoutineEditor.jsx) and [dispatch and run identity](../desktop/src/App.jsx)
- Core repository, `routes/api.php`, `app/Support/OrbitWorkspace.php`, `app/Http/Controllers/Api/Orbit/WorkspaceDatabaseController.php` and `app/Models/PropertyDefinition.php`
