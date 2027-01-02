/* global document, window, history */

const validId = (id) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    id,
  );

export function routeFor(path) {
  if (path === "/") return { kind: "list" };
  if (path === "/new") return { kind: "new" };
  const parts = path.split("/").filter(Boolean);
  if (parts.length === 1 && validId(parts[0]))
    return { kind: "detail", id: parts[0] };
  if (parts.length === 2 && parts[1] === "edit" && validId(parts[0]))
    return { kind: "edit", id: parts[0] };
  return { kind: "unavailable" };
}

export function createTaskRouting({
  getProfile,
  getRoute,
  setRoute,
  isBusy,
  editor,
  confirmation,
  loadRoute,
  rememberListScroll,
}) {
  if (!Number.isInteger(history.state?.dailyIndex))
    history.replaceState(
      { ...history.state, dailyIndex: 0, page: "My Tasks" },
      "",
      window.location.href,
    );
  let popIndex = history.state.dailyIndex;
  let bypassPop = false;
  let guardingPop = false;

  async function leave(intent, trigger) {
    if (editor.isSaving() || isBusy()) return false;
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
    if (!getProfile()) return Promise.resolve(false);
    return leave(() => {
      if (getRoute().kind === "list") rememberListScroll();
      const state = { dailyIndex: replace ? popIndex : popIndex + 1, page };
      if (replace) history.replaceState(state, "", path);
      else {
        history.pushState(state, "", path);
        popIndex++;
      }
      setRoute(routeFor(path));
      void loadRoute();
      window.scrollTo(0, 0);
    }, trigger);
  }

  function navigatePage(page) {
    if (!getProfile()) return Promise.resolve(false);
    if (page === "Settings") return navigate("/", { page });
    return navigate("/", { page: "My Tasks" });
  }

  function replaceRoute(path) {
    setRoute(routeFor(path));
    history.replaceState({ ...history.state, page: "My Tasks" }, "", path);
  }

  window.addEventListener("popstate", (event) => {
    if (!getProfile()) return;
    const nextIndex = event.state?.dailyIndex;
    if (bypassPop) {
      bypassPop = false;
      popIndex = nextIndex ?? popIndex;
      setRoute(routeFor(window.location.pathname));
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
    setRoute(routeFor(window.location.pathname));
    void loadRoute();
  });
  window.addEventListener("beforeunload", (event) => {
    if (getProfile() && editor.isDirty()) {
      event.preventDefault();
      event.returnValue = "";
    }
  });

  return {
    navigate,
    navigatePage,
    replaceRoute,
    reset() {
      history.replaceState(
        { ...history.state, page: "My Tasks" },
        "",
        window.location.href,
      );
    },
  };
}
