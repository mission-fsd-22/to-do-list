/* global URLSearchParams */
import { createTaskEditor } from "./task-editor.js";
import { createTaskList } from "./task-list.js";
import { requestJson } from "./json-transport.js";
import { createTaskDiscoveryUI } from "./task-discovery-ui.js";
import { localDay, localMidnight } from "./local-calendar.js";

const unavailable = "Layanan tugas sedang tidak tersedia. Coba lagi nanti.";

function discoveryPath(query) {
  const params = new URLSearchParams({
    localDay: localDay(),
    view: query.view,
    sort: query.sort,
    order: query.order,
    page: String(query.page),
    pageSize: String(query.pageSize),
  });
  if (query.search) params.set("search", query.search);
  if (query.priority) params.set("priority", query.priority);
  if (query.from || query.to) {
    params.set("dateField", query.dateField);
    if (query.from) params.set("from", query.from);
    if (query.to) params.set("to", query.to);
    if (query.dateField.endsWith("At")) {
      if (query.from) params.set("fromInstant", localMidnight(query.from));
      if (query.to) params.set("toExclusive", localMidnight(query.to, true));
    }
  }
  return `/api/tasks?${params}`;
}

export function createTaskWorkspace(root, { onSessionLost }) {
  const host = root.querySelector("#tasks");
  const error = root.querySelector("#taskError");
  const newButton = root.querySelector("#new");
  let profile = null;
  let generation = 0;
  let reloadGeneration = 0;
  let editingId = null;
  let busy = false;
  const discovery = createTaskDiscoveryUI(
    root,
    () => {
      list.clearSelection();
      if (profile) void reload();
    },
    (all) => list.selectAll(all),
  );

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
    const request = ++reloadGeneration;
    try {
      const result = await requestJson(discoveryPath(discovery.getQuery()));
      if (current !== generation || request !== reloadGeneration) return false;
      if (!result.ok) {
        report(issue(result));
        return false;
      }
      discovery.render(result.body);
      list.setTasks(
        result.body.tasks,
        JSON.stringify(discovery.getQuery()),
        result.body.page,
      );
      if (!keepError) report("");
      return true;
    } catch {
      if (current === generation && request === reloadGeneration)
        report(unavailable);
      return false;
    }
  }
  async function mutate(path, options) {
    if (busy || !profile)
      return { error: "Task operation already in progress." };
    busy = true;
    const current = generation;
    try {
      const result = await requestJson(path, options);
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

  const list = createTaskList(host, (selection) =>
    discovery.renderSelection(selection),
  );
  newButton.addEventListener("click", () => {
    if (!profile) return;
    editingId = null;
    void editor.open({ mode: "create", profile, trigger: newButton });
  });
  function reset() {
    generation++;
    reloadGeneration++;
    profile = null;
    editingId = null;
    editor.close();
    list.clear();
    discovery.reset();
    report("");
  }
  return {
    setProfile(next) {
      generation++;
      reloadGeneration++;
      profile = next;
      list.clear();
      discovery.reset();
      void reload();
    },
    updateProfile(next) {
      profile = next;
    },
    async clearAll() {
      reloadGeneration++;
      list.clear();
      discovery.reset();
      return reload();
    },
    getSelection: () => list.selection(),
    reset,
  };
}
