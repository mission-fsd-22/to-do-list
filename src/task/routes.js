import { validateDiscoveryQuery } from "./discovery.js";
import {
  TaskValidationError,
  validateTaskDraft,
  validateTaskStatus,
} from "./contract.js";
import {
  createTask,
  deleteAllTasks,
  deleteSelectedTasks,
  deleteTask,
  getTask,
  listTasks,
  setTaskStatus,
  setSelectedTasksDone,
  updateTask,
} from "./repository.js";

export function registerTaskRoutes(app, pool, sameOrigin, profileForRequest) {
  function taskId(request, response) {
    const value = request.params.id;
    if (!/^[1-9]\d*$/.test(value) || BigInt(value) > 18446744073709551615n) {
      response.status(400).json({ error: "validation_error", field: "id" });
      return null;
    }
    return value;
  }

  function selectedTaskIds(body) {
    const values = body?.ids;
    if (!Array.isArray(values) || values.length < 1 || values.length > 50) {
      throw new TaskValidationError("ids");
    }
    const ids = values.map((value) => {
      const string =
        typeof value === "number" && Number.isSafeInteger(value)
          ? String(value)
          : value;
      if (
        typeof string !== "string" ||
        !/^[1-9]\d*$/.test(string) ||
        BigInt(string) > 18446744073709551615n
      ) {
        throw new TaskValidationError("ids");
      }
      return BigInt(string).toString();
    });
    if (new Set(ids).size !== ids.length) throw new TaskValidationError("ids");
    return ids;
  }

  async function taskRequest(request, response, action) {
    const profile = await profileForRequest(request, response);
    if (!profile) return;
    try {
      await action(profile.id);
    } catch (error) {
      if (error instanceof TaskValidationError) {
        response
          .status(400)
          .json({ error: "validation_error", field: error.field });
      } else {
        response.status(503).json({ error: "service_unavailable" });
      }
    }
  }

  app.post("/api/tasks", sameOrigin, (request, response) =>
    taskRequest(request, response, async (accountId) => {
      const draft = validateTaskDraft(request.body);
      response.status(201).json(await createTask(pool, accountId, draft));
    }),
  );
  app.get("/api/tasks", (request, response) =>
    taskRequest(request, response, async (accountId) => {
      const criteria = validateDiscoveryQuery(request.originalUrl);
      const result = await listTasks(pool, accountId, criteria);
      response.status(200).json(criteria ? result : { tasks: result });
    }),
  );
  app.delete("/api/tasks", sameOrigin, (request, response) =>
    taskRequest(request, response, async (accountId) => {
      await deleteAllTasks(pool, accountId);
      response.status(204).end();
    }),
  );
  app.post("/delete", sameOrigin, (request, response) =>
    taskRequest(request, response, async (accountId) => {
      const ids = selectedTaskIds(request.body);
      response
        .status(200)
        .json(await deleteSelectedTasks(pool, accountId, ids));
    }),
  );
  app.post("/api/tasks/selected/done", sameOrigin, (request, response) =>
    taskRequest(request, response, async (accountId) => {
      const ids = selectedTaskIds(request.body);
      response
        .status(200)
        .json(await setSelectedTasksDone(pool, accountId, ids));
    }),
  );
  app.get("/api/tasks/:id", (request, response) =>
    taskRequest(request, response, async (accountId) => {
      const id = taskId(request, response);
      if (!id) return;
      const task = await getTask(pool, id, accountId);
      response.status(task ? 200 : 404).json(task || { error: "not_found" });
    }),
  );
  app.put("/api/tasks/:id", sameOrigin, (request, response) =>
    taskRequest(request, response, async (accountId) => {
      const id = taskId(request, response);
      if (!id) return;
      const draft = validateTaskDraft(request.body);
      const task = await updateTask(pool, id, accountId, draft);
      response.status(task ? 200 : 404).json(task || { error: "not_found" });
    }),
  );
  app.patch("/api/tasks/:id/status", sameOrigin, (request, response) =>
    taskRequest(request, response, async (accountId) => {
      const id = taskId(request, response);
      if (!id) return;
      const status = validateTaskStatus(request.body);
      const task = await setTaskStatus(pool, id, accountId, status);
      response.status(task ? 200 : 404).json(task || { error: "not_found" });
    }),
  );
  app.delete("/api/tasks/:id", sameOrigin, (request, response) =>
    taskRequest(request, response, async (accountId) => {
      const id = taskId(request, response);
      if (!id) return;
      if (!(await deleteTask(pool, id, accountId))) {
        response.status(404).json({ error: "not_found" });
        return;
      }
      response.status(204).end();
    }),
  );
}
