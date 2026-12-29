/* global document */
import { createTaskEditor } from "./task-editor.js";
import { createTaskList } from "./task-list.js";

const unavailable = "Layanan tugas sedang tidak tersedia. Coba lagi nanti.";

async function request(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers: options.body ? { "Content-Type": "application/json" } : {},
  });
  const body =
    response.status === 204 ? null : await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, body };
}

export function createTaskWorkspace(root, { onSessionLost }) {
  const host = root.querySelector("#tasks");
  const error = root.querySelector("#taskError");
  const newButton = root.querySelector("#new");
  const deleteDialog = document.createElement("dialog");
  deleteDialog.className = "task-delete-dialog";
  deleteDialog.innerHTML = `<form method="dialog"><h2>Delete this task?</h2><p id="deleteTaskName"></p><p id="deleteTaskError" class="danger" role="alert"></p><div class="task-delete-actions"><button value="cancel">Cancel</button><button id="confirmDelete" class="primary" value="confirm">Delete</button></div></form>`;
  root.append(deleteDialog);
  let profile = null;
  let generation = 0;
  let editingId = null;
  let deleting = null;
  let deleteTrigger = null;
  let busy = false;

  function report(message) {
    error.textContent = message || "";
  }
  function issue(result) {
    if (result.status === 401) {
      reset();
      onSessionLost();
      return "Your session has expired. Please sign in again.";
    }
    return result.status === 404
      ? "This task is no longer available."
      : result.status === 400
        ? "Periksa kembali data yang diisi."
        : unavailable;
  }
  async function reload({ keepError = false } = {}) {
    const current = generation;
    try {
      const result = await request("/api/tasks");
      if (current !== generation) return false;
      if (!result.ok) {
        report(issue(result));
        return false;
      }
      list.setTasks(result.body.tasks);
      if (!keepError) report("");
      return true;
    } catch {
      if (current === generation) report(unavailable);
      return false;
    }
  }
  async function mutate(path, options) {
    if (busy || !profile)
      return { error: "Task operation already in progress." };
    busy = true;
    const current = generation;
    try {
      const result = await request(path, options);
      if (current !== generation) return { error: "Session changed." };
      if (!result.ok) {
        const message = issue(result);
        report(message);
        if (result.status === 404) void reload({ keepError: true });
        return { error: message };
      }
      if (!(await reload()))
        return { error: "Task changed, but the list could not be refreshed." };
      return { ok: true };
    } catch {
      if (current === generation) report(unavailable);
      return { error: unavailable };
    } finally {
      busy = false;
    }
  }

  const editor = createTaskEditor(root, {
    onSave: async (draft) => {
      const result = await mutate(
        editingId ? `/api/tasks/${editingId}` : "/api/tasks",
        { method: editingId ? "PUT" : "POST", body: JSON.stringify(draft) },
      );
      return result.ok ? true : result;
    },
  });

  async function edit(task, trigger) {
    if (!profile) return;
    const current = generation;
    try {
      const result = await request(`/api/tasks/${task.id}`);
      if (current !== generation) return;
      if (!result.ok) {
        report(issue(result));
        if (result.status === 404) void reload({ keepError: true });
        return;
      }
      editingId = task.id;
      await editor.open({ mode: "edit", task: result.body, profile, trigger });
    } catch {
      if (current === generation) report(unavailable);
    }
  }
  const list = createTaskList(host, {
    onEdit: (task) => void edit(task, document.activeElement),
    onStatus: (task, status) =>
      void mutate(`/api/tasks/${task.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }),
    onChecklist: (task, content) =>
      void mutate(`/api/tasks/${task.id}`, {
        method: "PUT",
        body: JSON.stringify({
          title: task.title,
          priority: task.priority,
          status: task.status,
          startDate: task.startDate,
          dueDate: task.dueDate,
          content,
        }),
      }),
    onDelete: (task) => {
      deleting = task;
      deleteTrigger = document.activeElement;
      deleteDialog.querySelector("#deleteTaskName").textContent = task.title;
      deleteDialog.querySelector("#deleteTaskError").textContent = "";
      deleteDialog.showModal();
    },
  });
  newButton.addEventListener("click", () => {
    if (!profile) return;
    editingId = null;
    void editor.open({ mode: "create", profile, trigger: newButton });
  });
  deleteDialog.addEventListener("close", async () => {
    if (deleteDialog.returnValue !== "confirm" || !deleting) {
      if (deleteTrigger?.isConnected) deleteTrigger.focus();
      return;
    }
    const task = deleting;
    deleting = null;
    const result = await mutate(`/api/tasks/${task.id}`, { method: "DELETE" });
    if (result.error) report(result.error);
    if (result.ok) newButton.focus();
    else if (deleteTrigger?.isConnected) deleteTrigger.focus();
  });
  function reset() {
    generation++;
    profile = null;
    editingId = null;
    deleting = null;
    deleteTrigger = null;
    editor.close();
    if (deleteDialog.open) deleteDialog.close();
    list.clear();
    report("");
  }
  return {
    setProfile(next) {
      generation++;
      profile = next;
      void reload();
    },
    reset,
  };
}
