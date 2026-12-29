const PROVIDER_TYPE = "workspace-provider";

function text(value) {
  return String(value ?? "").trim();
}

function list(value) {
  return Array.isArray(value) ? value : [];
}

export function normalizeWorkspaceProviderManifest(value = {}) {
  const id = text(value.id);
  const name = text(value.name);
  if (!id || !name || value.type !== PROVIDER_TYPE) {
    throw new Error("Workspace provider manifests need an id, name, and workspace-provider type.");
  }
  return {
    schemaVersion: text(value.schemaVersion || value.schema_version || "1.0"),
    id,
    type: PROVIDER_TYPE,
    name,
    version: text(value.version || "1.0.0"),
    capabilities: [...new Set(list(value.capabilities).map(text).filter(Boolean))],
    permissions: [...new Set(list(value.permissions).map(text).filter(Boolean))],
    mcp: value.mcp && typeof value.mcp === "object" ? { ...value.mcp } : null,
  };
}

export function normalizeWorkspaceDatabase(value = {}) {
  const id = text(value.id);
  const slug = text(value.slug);
  const name = text(value.name);
  if (!id || !slug || !name) return null;
  return {
    id,
    slug,
    name,
    pluralName: text(value.pluralName || value.plural_name || name),
    templateKey: text(value.templateKey || value.template_key),
    icon: text(value.icon),
    description: text(value.description),
    color: text(value.color),
    navigationEnabled: value.navigationEnabled ?? value.navigation_enabled ?? true,
    recordsCount: Number(value.recordsCount ?? value.records_count ?? 0) || 0,
  };
}

export function normalizeWorkspaceProperty(value = {}) {
  const key = text(value.key);
  const name = text(value.name);
  if (!key || !name) return null;
  return {
    id: text(value.id),
    key,
    name,
    type: text(value.type || "text"),
    description: text(value.description),
    required: Boolean(value.required),
    position: Number(value.position ?? 0) || 0,
    config: value.config && typeof value.config === "object" ? { ...value.config } : {},
  };
}

export function normalizeWorkspaceLayoutSection(value = {}) {
  const type = text(value.type);
  if (!type) return null;
  return {
    type,
    title: text(value.title || type),
    keys: list(value.keys).map(text).filter(Boolean),
  };
}

export function normalizeWorkspaceRelationType(value = {}) {
  const id = text(value.id);
  const name = text(value.name);
  if (!id || !name) return null;
  const related = normalizeWorkspaceDatabase(value.related_database || value.relatedDatabase || value.target_database || value.targetDatabase || value.target_object_type || {});
  return {
    id,
    slug: text(value.slug),
    name,
    inverseName: text(value.inverseName || value.inverse_name),
    cardinality: text(value.cardinality || "many_to_many"),
    relatedDatabase: related,
    targetDatabase: normalizeWorkspaceDatabase(value.target_database || value.targetDatabase || value.target_object_type || related || {}),
    sourceDatabase: normalizeWorkspaceDatabase(value.source_database || value.sourceDatabase || {}),
  };
}

export function normalizeWorkspaceCapability(value) {
  if (typeof value === "string") return { name: text(value), config: {} };
  const name = text(value?.name || value?.capability);
  if (!name) return null;
  return { name, config: value?.config && typeof value.config === "object" ? { ...value.config } : {} };
}

export function normalizeWorkspaceDatabaseDetail(value = {}, providerId = "") {
  const source = value.database && typeof value.database === "object" ? value.database : value;
  const database = normalizeWorkspaceDatabase(source);
  if (!database) return null;
  return {
    ...database,
    providerId: text(providerId),
    properties: list(source.properties).flatMap((property) => {
      const normalized = normalizeWorkspaceProperty(property);
      return normalized ? [normalized] : [];
    }),
    layout: list(source.layout || source.record_layout).flatMap((section) => {
      const normalized = normalizeWorkspaceLayoutSection(section);
      return normalized ? [normalized] : [];
    }),
    availableLayoutSections: list(source.available_layout_sections || source.availableLayoutSections).flatMap((section) => {
      const normalized = normalizeWorkspaceLayoutSection(section);
      return normalized ? [normalized] : [];
    }),
    capabilities: list(source.capabilities).flatMap((capability) => {
      const normalized = normalizeWorkspaceCapability(capability);
      return normalized ? [normalized] : [];
    }),
    views: list(source.views),
    relations: list(source.relations).flatMap((relation) => {
      const normalized = normalizeWorkspaceRelationType(relation);
      return normalized ? [normalized] : [];
    }),
    incomingRelations: list(source.incoming_relations || source.incomingRelations).flatMap((relation) => {
      const normalized = normalizeWorkspaceRelationType(relation);
      return normalized ? [normalized] : [];
    }),
    actions: list(source.actions),
    propertyTypes: list(source.property_types || source.propertyTypes).map(text).filter(Boolean),
    capabilityCatalog: list(source.capability_catalog || source.capabilityCatalog).map(text).filter(Boolean),
  };
}

export function normalizeWorkspaceCatalog(value = {}, providerId = "") {
  const workspace = value.workspace && typeof value.workspace === "object" ? value.workspace : {};
  const databases = list(value.databases).flatMap((database) => {
    const normalized = normalizeWorkspaceDatabaseDetail(database, providerId);
    return normalized ? [normalized] : [];
  });
  const databaseFromCatalog = (candidate) => {
    const reference = normalizeWorkspaceDatabase(candidate || {});
    if (!reference) return null;
    return databases.find((database) => database.id === reference.id || database.slug === reference.slug)
      || normalizeWorkspaceDatabaseDetail(candidate, providerId);
  };

  return {
    providerId: text(providerId),
    schemaVersion: Number(value.schemaVersion ?? value.schema_version ?? 0) || 0,
    workspace: { id: text(workspace.id), name: text(workspace.name) },
    ...(value.project_data_supported && { projectDataSupported: true }),
    projectDatabase: databaseFromCatalog(value.projectDatabase || value.project_database),
    taskDatabase: databaseFromCatalog(value.taskDatabase || value.task_database),
    databases,
  };
}

export function normalizeWorkspaceProject(value = {}, providerId = "") {
  const id = text(value.id || value.external_id);
  const name = text(value.name || value.title);
  if (!id || !name) return null;
  return {
    id,
    providerId: text(value.providerId || value.provider_id || providerId),
    name,
    database: normalizeWorkspaceDatabase(value.database || {}),
    initials: text(value.initials),
    status: text(value.status || "active"),
    health: text(value.health || "healthy"),
    website: text(value.website),
    primaryContact: value.primaryContact || value.primary_contact || null,
    services: list(value.services),
    openTaskCount: Number(value.openTaskCount ?? value.open_task_count ?? 0) || 0,
    lastActivityAt: text(value.lastActivityAt || value.last_activity_at),
    lastActivityLabel: text(value.lastActivityLabel || value.last_activity_label),
  };
}

export function normalizeTodayItem(value = {}, providerId = "") {
  const id = text(value.id);
  const project = normalizeWorkspaceProject(value.project || {}, providerId);
  const title = text(value.title);
  if (!id || !title) return null;
  return {
    id,
    providerId: text(value.providerId || value.provider_id || providerId),
    database: normalizeWorkspaceDatabase(value.database || {}),
    projectId: text(project?.id),
    project,
    title,
    data: value.data && typeof value.data === "object" ? { ...value.data } : {},
    state: text(value.state || value.status || "Backlog"),
    service: value.service && typeof value.service === "object" ? { ...value.service } : null,
    group: text(value.group),
    dueDate: text(value.dueDate || value.due_date),
    dueLabel: text(value.dueLabel || value.due_label),
    blocker: text(value.blocker),
    isDueToday: Boolean(value.isDueToday ?? value.is_due_today),
    isDueThisWeek: Boolean(value.isDueThisWeek ?? value.is_due_this_week),
    isOverdue: Boolean(value.isOverdue ?? value.is_overdue),
    isBlocked: Boolean(value.isBlocked ?? value.is_blocked),
    isAgentReady: Boolean(value.isAgentReady ?? value.is_agent_ready),
    updatedAt: text(value.updatedAt || value.updated_at),
    updatedLabel: text(value.updatedLabel || value.updated_label),
    priority: Number(value.priority ?? 5),
    rank: Number(value.rank ?? 0) || 0,
    completed: Boolean(value.completed ?? String(value.state || value.status).toLowerCase() === "done"),
  };
}

export function normalizeWorkspaceRecord(value = {}) {
  const id = text(value.id);
  if (!id) return null;
  return {
    id,
    title: text(value.title),
    data: value.data && typeof value.data === "object" ? { ...value.data } : {},
    revision: Number(value.revision ?? 0) || 0,
    updatedAt: text(value.updatedAt || value.updated_at),
    archivedAt: text(value.archivedAt || value.archived_at),
    url: text(value.url),
    kind: text(value.kind),
  };
}

export function normalizeWorkspaceRecordRelation(value = {}) {
  const id = text(value.id);
  const record = normalizeWorkspaceRecord(value.record || {});
  if (!id || !record) return null;
  return {
    id,
    label: text(value.label),
    record: {
      ...record,
      database: normalizeWorkspaceDatabase(value.record.database || value.record.object_type || {}),
    },
  };
}

export function normalizeWorkspaceRecordForm(value) {
  if (!value || typeof value !== "object") return null;
  const publication = value.publication && typeof value.publication === "object"
    ? {
      live: Boolean(value.publication.live),
      slug: text(value.publication.slug),
      url: text(value.publication.url),
      publishedAt: text(value.publication.published_at || value.publication.publishedAt),
      unpublishedAt: text(value.publication.unpublished_at || value.publication.unpublishedAt),
    }
    : null;
  return {
    schemaProperty: text(value.schema_property || value.schemaProperty || "schema"),
    descriptionProperty: text(value.description_property || value.descriptionProperty || "description"),
    submissionsCount: Number(value.submissions_count ?? value.submissionsCount ?? 0) || 0,
    recentSubmissions: list(value.recent_submissions || value.recentSubmissions).flatMap((submission) => {
      if (!submission || typeof submission !== "object") return [];
      const id = text(submission.id);
      if (!id) return [];
      return [{
        id,
        data: submission.data && typeof submission.data === "object" && !Array.isArray(submission.data)
          ? { ...submission.data }
          : {},
        submittedAt: text(submission.submitted_at || submission.submittedAt),
        deliveries: list(submission.deliveries).flatMap((delivery) => {
          const deliveryId = text(delivery?.id);
          if (!deliveryId) return [];
          return [{
            id: deliveryId,
            destinationId: text(delivery.destination_id || delivery.destinationId),
            destinationName: text(delivery.destination_name || delivery.destinationName),
            destinationType: text(delivery.destination_type || delivery.destinationType),
            status: text(delivery.status),
            attempts: Number(delivery.attempts || 0) || 0,
            result: delivery.result && typeof delivery.result === "object" ? { ...delivery.result } : null,
            error: text(delivery.error),
            deliveredAt: text(delivery.delivered_at || delivery.deliveredAt),
          }];
        }),
      }];
    }),
    destinations: list(value.destinations).flatMap((destination) => {
      const id = text(destination?.id);
      const type = text(destination?.type);
      if (!id || !type) return [];
      return [{
        id,
        type,
        name: text(destination.name),
        enabled: destination.enabled !== false,
        config: destination.config && typeof destination.config === "object" ? { ...destination.config } : {},
        deliveredCount: Number(destination.delivered_count ?? destination.deliveredCount ?? 0) || 0,
        failedCount: Number(destination.failed_count ?? destination.failedCount ?? 0) || 0,
      }];
    }),
    destinationDatabases: list(value.destination_databases || value.destinationDatabases).flatMap((database) => {
      const normalized = normalizeWorkspaceDatabaseDetail(database);
      return normalized ? [normalized] : [];
    }),
    publication,
  };
}

export function normalizeWorkspaceRecordEditor(value = {}) {
  if (!value || typeof value !== "object") return null;
  const record = normalizeWorkspaceRecord(value.record || {});
  if (!record) return null;
  return {
    record,
    form: normalizeWorkspaceRecordForm(value.form),
    relations: list(value.relations).flatMap((relation) => {
      const normalized = normalizeWorkspaceRecordRelation(relation);
      return normalized ? [normalized] : [];
    }),
    relationTypes: list(value.relationTypes || value.relation_types).map((relationType) => ({
      id: text(relationType.id),
      name: text(relationType.name),
      targetDatabase: normalizeWorkspaceDatabase(relationType.target_database || relationType.targetDatabase || relationType.target_object_type || {}),
      records: list(relationType.records).flatMap((recordValue) => {
        const normalized = normalizeWorkspaceRecord(recordValue);
        return normalized ? [normalized] : [];
      }),
      nextPage: relationType.next_page || relationType.nextPage || null,
    })).filter((relationType) => relationType.id && relationType.name),
    events: list(value.events).map((event) => ({
      id: text(event.id),
      type: text(event.type),
      actor: text(event.actor),
      createdAt: text(event.created_at || event.createdAt),
    })),
    eventsNextPage: value.events_next_page || value.eventsNextPage || null,
  };
}

export function normalizeWorkspaceRecordsPage(value = {}, providerId = "") {
  const database = normalizeWorkspaceDatabaseDetail(value.database || value, providerId);
  if (!database) return null;
  return {
    database,
    records: list(value.records).flatMap((record) => {
      const normalized = normalizeWorkspaceRecord(record);
      return normalized ? [normalized] : [];
    }),
    search: text(value.search),
    openRecord: normalizeWorkspaceRecordEditor(value.open_record || value.openRecord),
  };
}

export function normalizeWorkspaceModule(value = {}) {
  const source = value.database || {};
  const database = normalizeWorkspaceDatabase(source);
  if (!database) return null;
  return {
    database: {
      ...database,
      capabilities: list(source.capabilities).flatMap((capability) => {
        const normalized = normalizeWorkspaceCapability(capability);
        return normalized ? [normalized] : [];
      }),
    },
    records: list(value.records).flatMap((record) => {
      const normalized = normalizeWorkspaceRecord(record);
      return normalized ? [normalized] : [];
    }),
  };
}

export function normalizeWorkspaceProjectDetail(value = {}, providerId = "") {
  const source = value.project || value;
  const project = normalizeWorkspaceProject(source, providerId);
  if (!project) return null;
  const tasks = list(value.tasks || value.items).flatMap((item) => {
    const normalized = normalizeTodayItem({ ...item, project }, providerId);
    return normalized ? [normalized] : [];
  });
  return {
    ...project,
    summary: value.summary && typeof value.summary === "object" ? { ...value.summary } : {},
    ...(Array.isArray(value.scoped_databases) && { scopedDatabases: value.scoped_databases }),
    modules: list(value.modules).flatMap((module) => {
      const normalized = normalizeWorkspaceModule(module);
      return normalized ? [normalized] : [];
    }),
    tasks,
  };
}

export function normalizeWorkspaceCanvasPlacement(value, providerId = "") {
  if (!value || typeof value !== "object") return null;
  const project = normalizeWorkspaceProject(value.project || {}, providerId);
  const documentSource = value.document && typeof value.document === "object" ? value.document : {};
  const documentId = text(documentSource.id);
  if (!project || !documentId) return null;
  return {
    canvasId: text(value.canvas_id || value.canvasId),
    project,
    document: {
      id: documentId,
      title: text(documentSource.title),
      url: text(documentSource.url),
      revision: Number(documentSource.revision ?? 0) || 0,
    },
  };
}

export function workspaceBinding({ providerId, project, item = null } = {}) {
  const focus = item || project;
  if (!providerId || !focus?.id) return null;
  const reference = (record, title) => ({
    databaseId: text(record?.database?.id),
    databaseSlug: text(record?.database?.slug),
    recordId: text(record?.id),
    title: text(title),
  });
  return {
    providerId: text(providerId),
    focus: reference(focus, item?.title || project?.name),
    context: item && project?.id ? [reference(project, project.name)] : [],
  };
}

export function workspaceBindingInstruction(binding) {
  if (!binding?.providerId || !binding?.focus?.recordId) return "";
  const recordLine = (label, record) => {
    const database = record.databaseSlug || record.databaseId || "unknown database";
    return `${label}: ${record.title || record.recordId} (${database} / ${record.recordId})`;
  };
  return [
    "This run is bound to records in the connected workspace. Keep every read and write scoped to this binding.",
    `Provider: ${binding.providerId}`,
    recordLine("Focus", binding.focus),
    ...list(binding.context).map((record) => recordLine("Context", record)),
    "Use the connected workspace MCP to read the live database schema and authoritative records. Write results and status back using those current properties rather than assuming fixed field names.",
  ].filter(Boolean).join("\n");
}
