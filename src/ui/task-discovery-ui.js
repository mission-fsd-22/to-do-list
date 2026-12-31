/* global document */
const views = ["Today", "Upcoming", "To Do", "Completed", "Overdue"];
const icons = ["☀", "↗", "☷", "✓", "◷"];
const fields = {
  startDate: "Start date",
  dueDate: "Due date",
  createdAt: "Created date",
  modifiedAt: "Modified date",
  completedAt: "Completed date",
};

export function createTaskDiscoveryUI(
  root,
  onChange,
  onSelectAll,
  onSelectedAction,
) {
  const region = document.createElement("div");
  region.className = "task-discovery";
  region.innerHTML = `<div class="filter-heading"><span>Task overview</span><button type="button" id="overviewToggle" aria-controls="stats" aria-expanded="true" aria-label="Collapse task overview" title="Collapse task overview"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 15 6-6 6 6"/></svg></button></div>
    <div class="stats" id="stats" role="group" aria-label="Quick task filters"></div>
    <div class="compact-tools"><input id="search" placeholder="Search tasks…" aria-label="Search tasks" maxlength="255"><div class="tool-anchor"><button type="button" id="filterToggle" class="icon-tool" title="Filters" aria-label="Filters" aria-expanded="false" aria-controls="filterPopup"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M4 12h16M4 17h16"/><circle cx="8" cy="7" r="2" fill="var(--surface)"/><circle cx="16" cy="12" r="2" fill="var(--surface)"/><circle cx="10" cy="17" r="2" fill="var(--surface)"/></svg><span id="filterDot" hidden></span></button><div id="filterPopup" class="tool-popup" hidden><div class="popup-heading">Filters<button type="button" id="closeFilters" aria-label="Close filters">×</button></div><label>Priority <select id="priorityFilter"><option value="">All priorities</option><option>HIGH</option><option>MEDIUM</option><option>LOW</option></select></label><div class="datefilters"><label>Date field <select id="dateField"><option value="startDate">Start date</option><option value="dueDate">Due date</option><option value="createdAt">Created date</option><option value="modifiedAt">Modified date</option><option value="completedAt">Completed date</option></select></label><label>From <input type="date" id="fromDate"></label><label>To <input type="date" id="toDate"></label><small id="rangeError" role="alert" class="danger"></small><div class="popup-actions"><button type="button" id="resetFilters">Reset</button><button type="button" id="applyFilters" class="primary">Apply</button></div></div></div></div><div class="tool-anchor"><button type="button" id="sortToggle" class="icon-tool" title="Sort" aria-label="Sort" aria-expanded="false" aria-controls="sortPopup"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4v16m-3-3 3 3 3-3M13 6h7m-7 6h5m-5 6h3"/></svg></button><div id="sortPopup" class="tool-popup sort-popup" hidden><label>Sort by <select id="sort"><option value="modifiedAt">Modified date</option><option value="createdAt">Created date</option><option value="startDate">Start date</option><option value="dueDate">Due date</option><option value="completedAt">Completed date</option><option value="title">Title</option><option value="priority">Priority</option></select></label><label>Order <select id="sortOrder"><option value="asc">Ascending</option><option value="desc" selected>Descending</option></select></label></div></div></div>
    <div id="activeFilters" aria-live="polite"></div><div id="selectedActions" class="selected-actions" hidden><span id="selectedCount" aria-live="polite"></span><button type="button" id="selectedDone" class="primary">Done</button><button type="button" id="selectedDelete" class="danger">Delete</button></div>`;
  root.querySelector("#taskError").before(region);
  const pager = document.createElement("div");
  pager.id = "pager";
  pager.className = "pager";
  root.querySelector("#tasks").after(pager);
  const get = (id) => region.querySelector(`#${id}`);
  let state = defaults();
  let counts = {};
  let selection = { visibleTaskIds: [], selectedTaskIds: [] };

  function defaults() {
    return {
      view: "All",
      search: "",
      priority: "",
      dateField: "startDate",
      from: "",
      to: "",
      sort: "modifiedAt",
      order: "desc",
      page: 1,
      pageSize: 10,
    };
  }
  function closeTools(focus = false) {
    for (const name of ["filter", "sort"]) {
      const button = get(`${name}Toggle`);
      const popup = get(`${name}Popup`);
      if (focus && !popup.hidden) button.focus();
      popup.hidden = true;
      button.setAttribute("aria-expanded", "false");
    }
  }
  function syncDraft() {
    for (const [control, value] of [
      ["priorityFilter", state.priority],
      ["dateField", state.dateField],
      ["fromDate", state.from],
      ["toDate", state.to],
    ])
      get(control).value = value;
    get("rangeError").textContent = "";
  }
  function change(patch, resetPage = true) {
    state = { ...state, ...patch, page: resetPage ? 1 : patch.page };
    renderLabels();
    renderCards();
    onChange();
  }
  function renderCards() {
    get("stats").replaceChildren(
      ...views.map((view, index) => {
        const card = document.createElement("button");
        card.type = "button";
        card.className = `stat filter-card${state.view === view ? " selected" : ""}`;
        card.setAttribute("aria-pressed", String(state.view === view));
        card.innerHTML = `<span class="stat-top"><span></span><span class="stat-icon" aria-hidden="true"></span></span><strong></strong><small></small>`;
        card.querySelector(".stat-top span").textContent = view;
        card.querySelector(".stat-icon").textContent = icons[index];
        card.querySelector("strong").textContent = String(counts[view] ?? 0);
        card.querySelector("small").textContent =
          state.view === view ? "Active filter" : "View tasks";
        card.addEventListener("click", () =>
          change({ view: state.view === view ? "All" : view }),
        );
        return card;
      }),
    );
  }
  function renderLabels() {
    const labels = [];
    if (state.view !== "All") labels.push(state.view);
    if (state.priority)
      labels.push(
        `Priority: ${state.priority[0]}${state.priority.slice(1).toLowerCase()}`,
      );
    if (state.from || state.to)
      labels.push(
        `${fields[state.dateField]}: ${state.from || "Any date"} – ${state.to || "Any date"}`,
      );
    const active = get("activeFilters");
    active.replaceChildren();
    const caption = document.createElement("span");
    caption.className = "muted";
    caption.textContent = labels.length ? "Active filters:" : "All tasks";
    active.append(caption);
    for (const label of labels) {
      const chip = document.createElement("span");
      chip.className = "active-filter-label";
      chip.textContent = label;
      active.append(chip);
    }
    const checkAll = document.createElement("button");
    checkAll.type = "button";
    checkAll.id = "selectPage";
    checkAll.className = "select-page";
    checkAll.addEventListener("click", () =>
      onSelectAll(
        selection.selectedTaskIds.length !== selection.visibleTaskIds.length,
      ),
    );
    active.append(checkAll);
    renderSelection(selection);
    const activeFilter = !!(state.priority || state.from || state.to);
    get("filterDot").hidden = !activeFilter;
    get("filterToggle").classList.toggle("has-filter", activeFilter);
  }
  function renderSelection(next, todoCount = 0) {
    selection = next;
    const actions = get("selectedActions");
    actions.hidden = !selection.selectedTaskIds.length;
    get("selectedCount").textContent =
      `${selection.selectedTaskIds.length} selected`;
    get("selectedDone").disabled = !todoCount;
    get("selectedDelete").disabled = !selection.selectedTaskIds.length;
    const button = get("selectPage");
    if (!button) return;
    const all =
      selection.visibleTaskIds.length > 0 &&
      selection.selectedTaskIds.length === selection.visibleTaskIds.length;
    button.disabled = !selection.visibleTaskIds.length;
    button.dataset.allSelected = String(all);
    button.textContent = all ? "Uncheck all" : "Check all";
    button.setAttribute(
      "aria-label",
      `${all ? "Uncheck" : "Check"} all visible tasks`,
    );
  }
  function renderPager(result) {
    const { total, page, pageSize } = result;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    pager.innerHTML = `<span></span><div class="pager-controls"><select aria-label="Tasks per page"><option value="10">10 / page</option><option value="25">25 / page</option><option value="50">50 / page</option></select><button type="button" aria-label="Previous page">‹</button><span></span><button type="button" aria-label="Next page">›</button></div>`;
    pager.firstElementChild.textContent = total
      ? `Showing ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total} tasks`
      : "0 tasks";
    const [size, prev, position, next] =
      pager.querySelector(".pager-controls").children;
    size.value = String(pageSize);
    size.addEventListener("change", () =>
      change({ pageSize: Number(size.value) }),
    );
    prev.disabled = page <= 1;
    next.disabled = page >= pages;
    position.textContent = `${page} / ${pages}`;
    prev.addEventListener("click", () => change({ page: page - 1 }, false));
    next.addEventListener("click", () => change({ page: page + 1 }, false));
  }
  get("search").addEventListener("input", () =>
    change({ search: get("search").value }),
  );
  get("selectedDone").addEventListener("click", () =>
    onSelectedAction("done", get("selectedDone")),
  );
  get("selectedDelete").addEventListener("click", () =>
    onSelectedAction("delete", get("selectedDelete")),
  );
  for (const name of ["filter", "sort"])
    get(`${name}Toggle`).addEventListener("click", () => {
      const opening = get(`${name}Popup`).hidden;
      closeTools();
      get(`${name}Popup`).hidden = !opening;
      get(`${name}Toggle`).setAttribute("aria-expanded", String(opening));
      if (opening) {
        if (name === "filter") syncDraft();
        get(`${name}Popup`).querySelector("select").focus();
      }
    });
  get("closeFilters").addEventListener("click", () => closeTools(true));
  get("applyFilters").addEventListener("click", () => {
    const from = get("fromDate").value;
    const to = get("toDate").value;
    if (from && to && from > to) {
      get("rangeError").textContent = "From date must not exceed To date.";
      return;
    }
    change({
      priority: get("priorityFilter").value,
      dateField: get("dateField").value,
      from,
      to,
    });
    closeTools(true);
  });
  get("resetFilters").addEventListener("click", () => {
    change({ priority: "", dateField: "startDate", from: "", to: "" });
    syncDraft();
  });
  for (const name of ["sort", "sortOrder"])
    get(name).addEventListener("change", () =>
      change({ [name === "sortOrder" ? "order" : "sort"]: get(name).value }),
    );
  get("overviewToggle").addEventListener("click", () => {
    const collapsed = get("stats").classList.toggle("overview-collapsed");
    get("overviewToggle").setAttribute("aria-expanded", String(!collapsed));
    const label = `${collapsed ? "Expand" : "Collapse"} task overview`;
    get("overviewToggle").setAttribute("aria-label", label);
    get("overviewToggle").title = label;
  });
  document.addEventListener("click", (event) => {
    if (!event.target.closest(".tool-anchor")) closeTools();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeTools(true);
  });
  renderCards();
  renderLabels();
  renderPager({ total: 0, page: 1, pageSize: 10 });
  return {
    getQuery: () => ({ ...state }),
    renderSelection,
    render(result) {
      counts = result.counts;
      state.page = result.page;
      renderCards();
      renderLabels();
      renderPager(result);
    },
    reset() {
      state = defaults();
      counts = {};
      get("search").value = "";
      get("sort").value = state.sort;
      get("sortOrder").value = state.order;
      syncDraft();
      closeTools();
      renderCards();
      renderLabels();
      renderPager({ total: 0, page: 1, pageSize: 10 });
    },
  };
}
