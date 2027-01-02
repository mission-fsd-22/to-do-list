/* global document, matchMedia */
import { settingsResult, settingsResultKind } from "../settings/result.js";
import { authMarkup, bindAuthView } from "../auth/view.js";
import { settingsMarkup, bindSettingsView } from "../settings/view.js";
const menuIcon =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';
const closeIcon =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const collapseIcon =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>';
const tasksIcon =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11M4 6h1M4 12h1M4 18h1"/></svg>';
const settingsIcon =
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2"/></svg>';

function shellMarkup() {
  return `<div class="mobile-bar"><button id="mobileMenu" aria-label="Open menu" aria-controls="sidebar" aria-expanded="false">${menuIcon}</button><strong>◈ Daily</strong></div>
    <button id="drawerBackdrop" aria-label="Close menu" tabindex="-1"></button>
    <aside id="sidebar" aria-label="Workspace sidebar"><div class="sidebar-head"><h2>◈ Daily</h2>
      <button id="sidebarToggle" aria-label="Collapse sidebar" title="Collapse sidebar" aria-expanded="true" aria-controls="sidebar">${collapseIcon}</button>
      <button id="mobileClose" aria-label="Close menu">${closeIcon}</button></div>
      <small>WORKSPACE</small><nav id="nav" aria-label="Workspace navigation" class="workspace-nav">
        <button class="active" aria-current="page" aria-label="My Tasks" title="My Tasks" type="button" data-page="My Tasks"><span class="nav-icon" aria-hidden="true">${tasksIcon}</span><span class="nav-label">My Tasks</span></button>
        <button aria-label="Settings" title="Settings" type="button" data-page="Settings"><span class="nav-icon" aria-hidden="true">${settingsIcon}</span><span class="nav-label">Settings</span></button>
      </nav><div class="profile" id="profile"></div><button id="logout" type="button">Keluar</button></aside>
    <main><header><div><small id="date"></small><h1 id="heading">My Tasks</h1><span class="muted">A little progress every day.</span></div><button class="primary" id="new" type="button">＋ New task</button></header>
      <section id="workspace"><p id="taskError" class="danger" role="alert"></p><div id="tasks" class="empty">No tasks match the current filters.</div></section>
      ${settingsMarkup()}
    </main>`;
}

/**
 * Shared visual contract for the account views and empty workspace.
 * The caller owns session state and supplies only a server-verified profile.
 */
export function createDailyUI(root, actions = {}) {
  root.innerHTML = authMarkup() + shellMarkup();
  const get = (id) => root.querySelector(`#${id}`);
  const mobileViewport = matchMedia("(max-width:700px)");
  let state = {
    view: "welcome",
    page: "My Tasks",
    route: "list",
    profile: null,
    error: null,
    settingsResult: settingsResult(),
    date: new Date(),
  };

  function closeDrawer(restoreFocus = false) {
    const wasOpen = document.body.classList.contains("drawer-open");
    document.body.classList.remove("drawer-open");
    get("mobileMenu").setAttribute("aria-expanded", "false");
    get("sidebar").inert =
      !state.profile || state.view !== "workspace" || mobileViewport.matches;
    root.querySelector("main").inert = false;
    root.querySelector(".mobile-bar").inert = false;
    if (wasOpen && restoreFocus && mobileViewport.matches)
      get("mobileMenu").focus();
  }

  function openDrawer() {
    if (!mobileViewport.matches || !state.profile) return;
    document.body.classList.add("drawer-open");
    get("mobileMenu").setAttribute("aria-expanded", "true");
    get("sidebar").inert = false;
    root.querySelector("main").inert = true;
    root.querySelector(".mobile-bar").inert = true;
    setTimeout(() => get("mobileClose").focus(), 0);
    actions.onOpenDrawer?.();
  }

  function render() {
    const signedOut = !state.profile || state.view !== "workspace";
    document.body.classList.toggle("signed-out", signedOut);
    document.body.classList.toggle(
      "dark",
      !signedOut && state.profile.theme === "dark",
    );
    if (signedOut) closeDrawer();
    for (const id of ["welcome", "loginForm", "registerForm"]) {
      const visibleId =
        { welcome: "welcome", login: "loginForm", register: "registerForm" }[
          state.view
        ] || "welcome";
      get(id).hidden = id !== (signedOut ? visibleId : "welcome");
    }
    get("authError").textContent = state.error || "";
    get("settingsMessage").textContent = state.settingsResult.message;
    get("settingsMessage").classList.toggle(
      "danger",
      [
        settingsResultKind.VALIDATION_ERROR,
        settingsResultKind.REQUEST_ERROR,
        settingsResultKind.REFRESH_ERROR,
      ].includes(state.settingsResult.kind),
    );
    for (const button of get("nav").querySelectorAll("button")) {
      const active = button.dataset.page === state.page;
      button.classList.toggle("active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    }
    get("heading").textContent =
      state.page === "Settings" ? "Settings" : "My Tasks";
    get("new").hidden = state.page !== "My Tasks" || state.route !== "list";
    document.body.dataset.taskRoute = state.route;
    get("workspace").hidden = state.page === "Settings";
    get("settings").hidden = state.page !== "Settings";
    get("profile").replaceChildren();
    if (!signedOut) {
      const name = document.createElement("strong");
      name.textContent = state.profile.name;
      const job = document.createElement("div");
      job.className = "muted";
      job.textContent = state.profile.jobTitle;
      get("profile").append(name, job);
      get("accountEmail").textContent = state.profile.email;
      get("date").textContent = state.date.toLocaleDateString(undefined, {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
      });
    }
    get("sidebar").inert = signedOut || mobileViewport.matches;
  }

  function setState(next) {
    const previousProfileId = state.profile?.id;
    if (next.profile === null)
      next = { ...next, page: "My Tasks", settingsResult: settingsResult() };
    state = { ...state, ...next };
    if (
      next.profile &&
      (next.profile.id !== previousProfileId ||
        next.settingsResult?.kind === settingsResultKind.PROFILE_SAVED)
    ) {
      get("username").value = next.profile.name;
      get("job").value = next.profile.jobTitle;
    }
    render();
  }

  function selectView(view) {
    if (!["welcome", "login", "register"].includes(view)) return;
    setState({ view, profile: null, error: null });
    actions.onSelectView?.(view);
  }

  bindAuthView(get, selectView, setState, actions);
  get("mobileMenu").addEventListener("click", openDrawer);
  get("mobileClose").addEventListener("click", () => closeDrawer(true));
  get("drawerBackdrop").addEventListener("click", () => closeDrawer(true));
  get("sidebarToggle").addEventListener("click", () => {
    const collapsed = document.body.classList.toggle("sidebar-collapsed");
    get("sidebarToggle").setAttribute("aria-expanded", String(!collapsed));
    get("sidebarToggle").setAttribute(
      "aria-label",
      collapsed ? "Expand sidebar" : "Collapse sidebar",
    );
    get("sidebarToggle").title = collapsed
      ? "Expand sidebar"
      : "Collapse sidebar";
  });
  get("logout").addEventListener("click", () => actions.onSignOut?.());
  get("settingsLogout").addEventListener("click", () => actions.onSignOut?.());
  for (const button of get("nav").querySelectorAll("button"))
    button.addEventListener("click", () => {
      const page = button.dataset.page;
      if (page === "Settings" && state.page !== page) {
        get("username").value = state.profile.name;
        get("job").value = state.profile.jobTitle;
      }
      if (actions.onNavigate) {
        void Promise.resolve(actions.onNavigate(page)).then((changed) => {
          if (changed) closeDrawer();
        });
      } else {
        setState({ page, settingsResult: settingsResult() });
        closeDrawer();
      }
    });
  bindSettingsView(get, setState, actions);
  mobileViewport.addEventListener("change", () => closeDrawer());
  document.addEventListener("keydown", (event) => {
    if (!document.body.classList.contains("drawer-open")) return;
    if (root.querySelector(".task-confirmation")?.open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      closeDrawer(true);
    } else if (event.key === "Tab") {
      const items = [
        get("mobileClose"),
        ...get("nav").querySelectorAll("button"),
        get("logout"),
      ];
      if (event.shiftKey && document.activeElement === items[0]) {
        event.preventDefault();
        items.at(-1).focus();
      } else if (!event.shiftKey && document.activeElement === items.at(-1)) {
        event.preventDefault();
        items[0].focus();
      }
    }
  });
  render();
  return { setState, selectView, openDrawer, closeDrawer };
}
