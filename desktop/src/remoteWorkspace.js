import {
  listMits,
  completeMit,
  listWorkspaceProjects,
  listWorkspaceToday,
  getWorkspaceProject,
  createDatabaseRecord,
  getDatabase,
} from "./workspaceProviderClient.js";
import { requiredSelectDefaults } from "./workspaceRecord.js";
import { todayPriorityItems } from "./todayWork.js";

// Resolve every ID against fresh provider data. The phone never supplies property keys.
export async function phoneWorkspace({ projectId, action, id, title }, begin, refresh) {
  const [focus, projects, today] = await Promise.all([listMits(), listWorkspaceProjects(), listWorkspaceToday()]);
  const project = projects.projects.find((p) => p.id === projectId);
  if (projectId && !project) throw new Error("This project is no longer available.");
  const due = todayPriorityItems(today.items, today.sources?.[0]?.date?.iso);
  const tasks = project
    ? (await getWorkspaceProject(project.providerId, project.id)).tasks
    : [...focus.items, ...due, ...focus.candidates];
  const unique = [...new Map(tasks.map((t) => [t.id, t])).values()];
  const item = unique.find((t) => t.id === id);
  if (action === "start" || action === "finish") {
    if (!item || item.completed) throw new Error("Refresh this list before continuing.");
    if (action === "start") {
      begin(item);
      return { started: true };
    }
    if (!focus.database?.id || item.database?.id !== focus.database.id)
      throw new Error("Completion is unavailable for this database.");
    await completeMit(item.id, true, focus.providerId);
    refresh();
    return { completed: true };
  }
  if (action === "add") {
    const db = focus.database?.slug || focus.database?.id;
    if (!db || !title?.trim()) throw new Error("Connect your workspace and enter a title.");
    const { database } = await getDatabase(focus.providerId, db);
    await createDatabaseRecord(focus.providerId, db, { title: title.trim(), data: requiredSelectDefaults(database) });
    refresh();
    return { created: true };
  }
  const priority = new Set([...focus.items, ...due].map((t) => t.id));
  return {
    name: focus.database?.name || "Todo",
    projects: projects.projects.map(({ id, name }) => ({ id, name })),
    tasks: unique.map((t) => ({
      id: t.id,
      title: t.title,
      project: t.project?.name,
      due: t.dueLabel,
      today: priority.has(t.id),
      completed: t.completed,
      canComplete: !!focus.database?.id && t.database?.id === focus.database.id,
    })),
  };
}
