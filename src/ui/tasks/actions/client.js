import { taskRequest } from "./api.js";

export const unavailable =
  "Layanan tugas sedang tidak tersedia. Coba lagi nanti.";
export const missing = "This task is no longer available.";

export function createTaskActions({
  getProfile,
  getRoute,
  getTask,
  getGeneration,
  list,
  confirmation,
  report,
  reload,
  loadRoute,
  issue,
  showUnavailable,
  replaceRoute,
}) {
  let busy = false;

  function actionMessage(kind, result) {
    const changed = result.changedCount;
    const skipped = result.skippedCount;
    const action = kind === "done" ? "marked Done" : "deleted";
    return `${changed} ${changed === 1 ? "task" : "tasks"} ${action}.${skipped ? ` ${skipped} skipped.` : ""}`;
  }

  async function submitSelected(kind, ids, current) {
    try {
      const result = await taskRequest(
        kind === "done" ? "/api/tasks/selected/done" : "/delete",
        { method: "POST", body: JSON.stringify({ ids }) },
      );
      if (current !== getGeneration()) return null;
      if (!result.ok) return { error: issue(result) };
      if (
        !Number.isInteger(result.body?.changedCount) ||
        !Number.isInteger(result.body?.skippedCount)
      )
        return { error: unavailable };
      return { body: result.body };
    } catch {
      return current === getGeneration() ? { error: unavailable } : null;
    }
  }

  async function selectedAction(kind, trigger) {
    if (busy || !getProfile() || getRoute().kind !== "list") return;
    const snapshot = [...new Set(list.selection().selectedTaskIds)];
    if (!snapshot.length || (kind === "done" && !list.selectedTodoCount()))
      return;
    const current = getGeneration();
    busy = true;
    try {
      if (kind === "delete") {
        const outcome = await confirmation.ask({
          kind: "delete",
          count: snapshot.length,
          trigger,
          intent: { source: "list" },
        });
        if (outcome !== "confirmed" || current !== getGeneration()) return;
      }
      trigger.disabled = true;
      const result = await submitSelected(kind, snapshot, current);
      if (!result) return;
      if (result.error) return report(result.error);
      list.clearSelection();
      if (await reload()) report(actionMessage(kind, result.body), true);
    } finally {
      busy = false;
      if (trigger.isConnected) trigger.disabled = false;
    }
  }

  async function deleteDetail(trigger) {
    const route = getRoute();
    if (busy || !getProfile() || route.kind !== "detail" || !getTask())
      return { error: "Task operation already in progress." };
    const snapshot = [String(route.id)];
    const current = getGeneration();
    busy = true;
    try {
      const outcome = await confirmation.ask({
        kind: "delete",
        count: 1,
        trigger,
        intent: { source: "detail" },
      });
      if (outcome !== "confirmed" || current !== getGeneration()) return {};
      trigger.disabled = true;
      const result = await submitSelected("delete", snapshot, current);
      if (!result) return {};
      if (result.error) return { error: result.error };
      replaceRoute("/");
      await loadRoute();
      if (current === getGeneration())
        report(actionMessage("delete", result.body), true);
      return {};
    } finally {
      busy = false;
      if (trigger.isConnected) trigger.disabled = false;
    }
  }

  async function save(value) {
    if (busy || !getProfile())
      return { error: "Task operation already in progress." };
    busy = true;
    const current = getGeneration();
    const route = getRoute();
    const isEdit = route.kind === "edit";
    try {
      const result = await taskRequest(
        isEdit ? `/api/tasks/${route.id}` : "/api/tasks",
        {
          method: isEdit ? "PUT" : "POST",
          body: JSON.stringify({
            ...value,
            status: isEdit ? getTask().status : "TODO",
          }),
        },
      );
      if (current !== getGeneration()) return { error: "Session changed." };
      if (!result.ok) {
        if (result.status === 401) issue(result);
        else if (result.status === 404) {
          showUnavailable();
          return { error: missing };
        }
        return {
          error:
            result.status === 400
              ? "Periksa kembali data yang diisi."
              : unavailable,
        };
      }
      replaceRoute(`/${String(result.body.id)}`);
      void loadRoute();
      return { ok: true };
    } catch {
      return { error: unavailable };
    } finally {
      busy = false;
    }
  }

  async function changeStatus(status) {
    if (busy || !getProfile() || !getTask())
      return { error: "Task operation already in progress." };
    busy = true;
    const current = getGeneration();
    try {
      const result = await taskRequest(`/api/tasks/${getRoute().id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      if (current !== getGeneration()) return { error: "Session changed." };
      if (!result.ok) {
        const message = issue(result);
        if (result.status === 404) showUnavailable();
        return { error: message };
      }
      await loadRoute();
      return { ok: true };
    } catch {
      return { error: unavailable };
    } finally {
      busy = false;
    }
  }

  return {
    selectedAction,
    deleteDetail,
    save,
    changeStatus,
    isBusy: () => busy,
  };
}
