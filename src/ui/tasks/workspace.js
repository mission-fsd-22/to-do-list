/* global document, window, history */
import { createTaskEditor } from "./editor/view.js";
import { createTaskConfirmation } from "./confirmation/view.js";
import { createTaskList } from "./list/view.js";
import { discoveryPath, taskRequest } from "./actions/api.js";
import { routeFor, createTaskRouting } from "./routing.js";
import { createTaskDiscoveryUI } from "./discovery/view.js";
import { createTaskActions, missing, unavailable } from "./actions/client.js";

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
  let actions;
  let listScroll = 0;
  const discovery = createTaskDiscoveryUI(
    root,
    () => {
      list.clearSelection();
      if (profile && route.kind === "list") void reload();
    },
    (all) => list.selectAll(all),
    (kind, trigger) => actions.selectedAction(kind, trigger),
  );
  root.querySelector("#pager").after(routeHost);
  let list;
  list = createTaskList(
    host,
    (selection) =>
      discovery.renderSelection(selection, list?.selectedTodoCount() ?? 0),
    (id) => navigate(`/${id}`),
  );
  const editor = createTaskEditor(routeHost, {
    onCancel: () => navigate(route.kind === "edit" ? `/${route.id}` : "/"),
    onBack: () => navigate("/"),
    onEdit: () => navigate(`/${route.id}/edit`),
    onSave: (value) => actions.save(value),
    onStatus: (status) => actions.changeStatus(status),
    onDelete: (trigger) => actions.deleteDetail(trigger),
  });
  function report(message, success = false) {
    error.textContent = message || "";
    error.classList.toggle("danger", !success);
    error.classList.toggle("muted", success);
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
      const result = await taskRequest(discoveryPath(discovery.getQuery()));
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
      const result = await taskRequest(`/api/tasks/${route.id}`);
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
  actions = createTaskActions({
    getProfile: () => profile,
    getRoute: () => route,
    getTask: () => currentTask,
    getGeneration: () => generation,
    list,
    confirmation,
    report,
    reload,
    loadRoute,
    issue,
    showUnavailable,
    replaceRoute: (path) => routing.replaceRoute(path),
  });
  const routing = createTaskRouting({
    getProfile: () => profile,
    getRoute: () => route,
    setRoute: (next) => {
      route = next;
    },
    isBusy: () => actions.isBusy(),
    editor,
    confirmation,
    loadRoute,
    rememberListScroll: () => {
      listScroll = window.scrollY;
    },
  });
  const navigate = (...args) => routing.navigate(...args);
  const navigatePage = (page) => routing.navigatePage(page);
  newButton.addEventListener("click", () =>
    navigate("/new", { trigger: newButton }),
  );
  function reset() {
    generation++;
    requestGeneration++;
    profile = null;
    currentTask = null;
    routing.reset();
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
    navigatePage,
    reset,
  };
}
