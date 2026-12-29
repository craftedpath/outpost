// Only the main process holds run credentials. No caller supplies an arbitrary URL.
function segment(id) {
  if (typeof id !== "string" || !/^[a-z0-9_-]{1,128}$/i.test(id))
    throw new Error("Choose a valid Project, database or schedule.");
  return id;
}

export function dataRequest(request, { action, project, database, row, routine, run, body = {} }, grant) {
  const projectBase = () => `projects/${segment(project)}/databases`;
  const db = () => `${projectBase()}/${segment(database)}`;
  const rows = () => `${db()}/records`;
  const record = () => `${rows()}/${segment(row)}`;
  const profile = () => `routines/${segment(routine)}/data`;
  const routes = {
    list: ["GET", projectBase],
    create: ["POST", projectBase],
    schema: ["GET", db],
    archive: ["POST", () => db() + "/archive"],
    restore: ["POST", () => db() + "/restore"],
    query: ["POST", () => rows() + "/query"],
    insert: ["POST", rows],
    show: ["GET", record],
    patch: ["PATCH", record],
    archive_row: ["DELETE", record],
    restore_row: ["POST", () => record() + "/restore"],
    profile: ["GET", profile],
    configure: ["PUT", profile],
    remove: ["DELETE", profile],
    checkpoint: ["GET", () => profile() + "/checkpoint"],
    save: ["PUT", () => profile() + "/checkpoint"],
    suspend: ["POST", () => profile() + "/suspend"],
    reset: ["POST", () => profile() + "/checkpoint/reset"],
    start: ["POST", () => profile() + "/runs"],
    finish: ["DELETE", () => profile() + "/runs/" + segment(run)],
    renew: ["POST", () => profile() + "/runs/" + segment(run) + "/renew"],
  };
  if (!Object.hasOwn(routes, action)) throw new Error("Unknown data operation.");
  const [method, path] = routes[action];
  return request("/api/orbit/v2/workspace/" + path(), {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(grant && { "X-Orbit-Grant": grant, "X-Orbit-Run-Kind": "routine" }),
    },
    ...(method !== "GET" && { body: JSON.stringify(body) }),
  });
}

export function createDataSession(request, send) {
  const tracking = request.scheduledRun?.tracking;
  const scheduled = Boolean(request.scheduledRun);
  const routine = tracking?.id;
  const project = tracking?.project;
  const run = request.runId;
  let session;
  let expires;
  let renewing;
  function requireToken(result) {
    if (typeof result?.token !== "string" || !result.token.trim()) {
      throw new Error("Outpost could not authorize tracking for this run.");
    }
    return result.token;
  }
  async function call(args) {
    if (!session) throw new Error("This routine has no active data connection.");
    if (Date.now() >= expires) {
      renewing ??= send({ action: "renew", routine, run })
        .then((result) => {
          session.token = requireToken(result);
          expires = Date.now() + 50 * 60000;
        })
        .finally(() => {
          renewing = null;
        });
      await renewing;
    }
    return send({ ...args, routine, project }, session.token);
  }
  return {
    scheduled,
    tracking,
    async start() {
      if (!tracking || session) return;
      const result = await send({
        action: "start",
        routine,
        body: { run_id: run, scope_record_id: project, folder_id: tracking.folder },
      });
      requireToken(result);
      session = result;
      expires = Date.now() + 50 * 60000;
    },
    async close() {
      if (!session) return;
      session = null;
      await send({ action: "finish", routine, run });
    },
    async read() {
      const checkpoint = await call({ action: "checkpoint" });
      return {
        checkpoint,
        bindings: session.bindings,
        settings: session.settings,
        setting_definitions: session.setting_definitions,
      };
    },
    save: (body) => call({ action: "save", body }),
    async rows({ action, database, row, body, project: selected }) {
      const allowed = ["query", "schema", "show", "insert", "patch"];
      if (!scheduled) allowed.push("list", "create");
      if (!allowed.includes(action)) throw new Error("Unavailable data operation.");
      if (scheduled) return call({ action, database, row, body });
      return send({ action, project: selected, database, row, body });
    },
    async profile(id) {
      if (scheduled) throw new Error("Schedules cannot inspect other profiles.");
      return send({ action: "profile", routine: id });
    },
    async configure(id, body) {
      if (scheduled) throw new Error("Schedules cannot change data access.");
      return send({ action: "configure", routine: id, body });
    },
  };
}
