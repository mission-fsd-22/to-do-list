/* global document, window, history, URLSearchParams */
import { createTaskEditor } from "./task-editor.js";
import { createTaskConfirmation } from "./task-confirmation.js";
import { createTaskList } from "./task-list.js";
import { requestJson } from "./json-transport.js";
import { createTaskDiscoveryUI } from "./task-discovery-ui.js";
import { localDay, localMidnight } from "./local-calendar.js";

const unavailable = "Layanan tugas sedang tidak tersedia. Coba lagi nanti.";
const missing = "This task is no longer available.";
const validId = (id) =>
  /^[1-9]\d*$/.test(id) &&
  id.length <= 20 &&
  BigInt(id) <= 18446744073709551615n;
function routeFor(path) {
  if (path === "/") return { kind: "list" };
  if (path === "/new") return { kind: "new" };
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 1 && validId(parts[0]))
    return { kind: "detail", id: parts[0] };
  if (parts.length === 2 && parts[1] === "edit" && validId(parts[0]))
    return { kind: "edit", id: parts[0] };
  return { kind: "unavailable" };
}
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
export function createTaskWorkspace(root, { onSessionLost, onRouteChange }) {
  const host = root.querySelector("#tasks");
  const error = root.querySelector("#taskError");
  const newButton = root.querySelector("#new");
  const routeHost = document.createElement("section");
  routeHost.id = "taskRoute";
  const confirmation = createTaskConfirmation(root);
  let profile = null;
  let generation = 0;
  let requestGeneration = 0;
  let route = routeFor(window.location.pathname);
  let currentTask = null;
  let busy = false;
  let listScroll = 0;
  let popIndex = 0;
  let bypassPop = false;
  let guardingPop = false;
  if (!Number.isInteger(history.state?.dailyIndex))
    history.replaceState(
      { ...history.state, dailyIndex: 0, page: "My Tasks" },
      "",
      window.location.href,
    );
  popIndex = history.state.dailyIndex;
  const discovery = createTaskDiscoveryUI(
    root,
    () => {
      list.clearSelection();
      if (profile && route.kind === "list") void reload();
    },
    (all) => list.selectAll(all),
  );
  root.querySelector("#pager").after(routeHost);
  const list = createTaskList(
    host,
    (selection) => discovery.renderSelection(selection),
    (id) => navigate(`/${id}`),
  );
  const editor = createTaskEditor(routeHost, {
    onCancel: () => navigate(route.kind === "edit" ? `/${route.id}` : "/"),
    onBack: () => navigate("/"),
    onEdit: () => navigate(`/${route.id}/edit`),
    onSave: save,
    onStatus: changeStatus,
  });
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
      ? missing
      : result.status === 400
        ? "Periksa kembali data yang diisi."
        : unavailable;
  }
  function showUnavailable() {
    editor.clear();
    routeHost.innerHTML =
      '<section class="task-route task-unavailable"><h2 tabindex="-1">This task is no longer available.</h2><button type="button">Back to tasks</button></section>';
    routeHost
      .querySelector("button")
      .addEventListener("click", () => navigate("/"));
    routeHost.querySelector("h2").focus();
  }
  function showRoute(kind, page = "My Tasks") {
    root.querySelector(".task-discovery").hidden =
      kind !== "list" || page === "Settings";
    host.hidden = kind !== "list" || page === "Settings";
    root.querySelector("#pager").hidden =
      kind !== "list" || page === "Settings";
    routeHost.hidden = kind === "list" || page === "Settings";
    onRouteChange?.({ route: kind, page });
  }
  async function reload({ keepError = false } = {}) {
    const current = generation;
    const request = ++requestGeneration;
    try {
      const result = await requestJson(discoveryPath(discovery.getQuery()));
      if (current !== generation || request !== requestGeneration) return false;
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
      if (current === generation && request === requestGeneration)
        report(unavailable);
      return false;
    }
  }
  async function loadRoute() {
    const current = generation;
    const token = ++requestGeneration;
    currentTask = null;
    report("");
    editor.clear();
    const page =
      history.state?.page === "Settings" && route.kind === "list"
        ? "Settings"
        : "My Tasks";
    showRoute(route.kind, page);
    if (page === "Settings") return;
    if (route.kind === "list") {
      if ((await reload()) && current === generation)
        window.scrollTo(0, listScroll);
      return;
    }
    if (route.kind === "new") {
      await editor.showForm("create", null, profile);
      return;
    }
    if (route.kind === "unavailable") {
      showUnavailable();
      return;
    }
    try {
      const result = await requestJson(`/api/tasks/${route.id}`);
      if (current !== generation || token !== requestGeneration) return;
      if (!result.ok) {
        if (result.status === 401) issue(result);
        else if (result.status === 404 || result.status === 400)
          showUnavailable();
        else {
          showUnavailable();
          report(unavailable);
        }
        return;
      }
      currentTask = result.body;
      if (route.kind === "edit")
        await editor.showForm("edit", currentTask, profile);
      else await editor.showDetail(currentTask, profile);
    } catch {
      if (current === generation && token === requestGeneration) {
        showUnavailable();
        report(unavailable);
      }
    }
  }
  async function save(value) {
    if (busy || !profile)
      return { error: "Task operation already in progress." };
    busy = true;
    const current = generation;
    const isEdit = route.kind === "edit";
    try {
      const result = await requestJson(
        isEdit ? `/api/tasks/${route.id}` : "/api/tasks",
        {
          method: isEdit ? "PUT" : "POST",
          body: JSON.stringify({
            ...value,
            status: isEdit ? currentTask.status : "TODO",
          }),
        },
      );
      if (current !== generation) return { error: "Session changed." };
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
      const id = String(result.body.id);
      route = { kind: "detail", id };
      history.replaceState(
        { ...history.state, page: "My Tasks" },
        "",
        `/${id}`,
      );
      void loadRoute();
      return { ok: true };
    } catch {
      return { error: unavailable };
    } finally {
      busy = false;
    }
  }
  async function changeStatus(status) {
    if (busy || !profile || !currentTask)
      return { error: "Task operation already in progress." };
    busy = true;
    const current = generation;
    try {
      const result = await requestJson(`/api/tasks/${route.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      if (current !== generation) return { error: "Session changed." };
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
  async function leave(intent, trigger) {
    if (editor.isSaving() || busy) return false;
    if (editor.isDirty()) {
      if (
        (await confirmation.ask({ kind: "dirty", trigger, intent })) !==
        "confirmed"
      )
        return false;
    }
    intent();
    return true;
  }
  function navigate(
    path,
    {
      replace = false,
      page = "My Tasks",
      trigger = document.activeElement,
    } = {},
  ) {
    if (!profile) return Promise.resolve(false);
    return leave(() => {
      if (route.kind === "list") listScroll = window.scrollY;
      const state = { dailyIndex: replace ? popIndex : popIndex + 1, page };
      if (replace) history.replaceState(state, "", path);
      else {
        history.pushState(state, "", path);
        popIndex++;
      }
      route = routeFor(path);
      void loadRoute();
      window.scrollTo(0, 0);
    }, trigger);
  }
  function navigatePage(page) {
    if (!profile) return Promise.resolve(false);
    if (page === "Settings") return navigate("/", { page });
    return navigate("/", { page: "My Tasks" });
  }
  window.addEventListener("popstate", (event) => {
    if (!profile) return;
    const nextIndex = event.state?.dailyIndex;
    if (bypassPop) {
      bypassPop = false;
      popIndex = nextIndex ?? popIndex;
      route = routeFor(window.location.pathname);
      void loadRoute();
      return;
    }
    if (guardingPop) {
      guardingPop = false;
      return;
    }
    if (editor.isDirty() && Number.isInteger(nextIndex)) {
      const delta = nextIndex - popIndex;
      if (!delta) return;
      guardingPop = true;
      history.go(-delta);
      void confirmation
        .ask({
          kind: "dirty",
          trigger: document.activeElement,
          intent: { delta },
        })
        .then((outcome) => {
          if (outcome === "confirmed") {
            bypassPop = true;
            history.go(delta);
          }
        });
      return;
    }
    popIndex = nextIndex ?? popIndex;
    route = routeFor(window.location.pathname);
    void loadRoute();
  });
  window.addEventListener("beforeunload", (event) => {
    if (profile && editor.isDirty()) {
      event.preventDefault();
      event.returnValue = "";
    }
  });
  newButton.addEventListener("click", () =>
    navigate("/new", { trigger: newButton }),
  );
  function reset() {
    generation++;
    requestGeneration++;
    profile = null;
    currentTask = null;
    history.replaceState(
      { ...history.state, page: "My Tasks" },
      "",
      window.location.href,
    );
    confirmation.close();
    editor.clear();
    list.clear();
    discovery.reset();
    report("");
  }
  return {
    setProfile(next) {
      generation++;
      profile = next;
      list.clear();
      discovery.reset();
      route = routeFor(window.location.pathname);
      void loadRoute();
    },
    updateProfile(next) {
      profile = next;
    },
    async clearAll() {
      return reload();
    },
    getSelection: () => list.selection(),
    navigatePage,
    reset,
  };
}
