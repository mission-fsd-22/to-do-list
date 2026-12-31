/* global document, window */
import { localDay } from "../shared/local-calendar.js";
import { validTaskContent } from "../shared/rich-content.js";

const node = (tag, content, className) => {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  if (className) element.className = className;
  return element;
};

function excerpt(content) {
  if (!validTaskContent(content)) return "Unable to display details.";
  return content.data.ops
    .map((op) => (typeof op.insert === "string" ? op.insert : ""))
    .join("")
    .trim();
}

function modifiedLabel(value, now = Date.now()) {
  const time = Date.parse(value);
  if (!Number.isFinite(time) || time > now) return "Modified date unavailable";
  const minutes = Math.floor((now - time) / 60000);
  if (minutes < 1) return "Modified just now";
  if (minutes < 60) return `Modified ${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Modified ${hours}h ago`;
  return `Modified ${Math.floor(hours / 24)}d ago`;
}

function overdue(task) {
  return task.status === "TODO" && task.dueDate && task.dueDate < localDay();
}

function cardDate(value, role, showYear) {
  const missing = node("span", "—");
  missing.setAttribute("aria-label", `No ${role.toLowerCase()} date`);
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return missing;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  if (
    year < 1000 ||
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  )
    return missing;
  const monthShort = new Intl.DateTimeFormat("en-GB", {
    month: "short",
  }).format(date);
  const monthLong = new Intl.DateTimeFormat("en-GB", {
    month: "long",
  }).format(date);
  const time = node(
    "time",
    `${String(day).padStart(2, "0")} ${monthShort}${showYear ? ` ${year}` : ""}`,
  );
  time.dateTime = value;
  time.setAttribute("aria-label", `${role} date ${day} ${monthLong} ${year}`);
  return time;
}

export function createTaskList(
  host,
  onSelectionChange = () => {},
  onOpen = () => {},
) {
  let tasks = [];
  let selected = new Set();
  let queryIdentity = "";
  let page = 1;

  function selection() {
    return {
      visibleTaskIds: tasks.map((task) => String(task.id)),
      selectedTaskIds: tasks
        .filter((task) => selected.has(String(task.id)))
        .map((task) => String(task.id)),
      queryIdentity,
      page,
    };
  }
  function announce() {
    onSelectionChange(selection());
  }
  function refreshTimes() {
    for (const task of tasks) {
      const label = host.querySelector(
        `[data-task-id="${task.id}"] .task-modified time`,
      );
      if (label) label.textContent = modifiedLabel(task.updatedAt);
    }
  }
  function render() {
    host.replaceChildren();
    host.classList.toggle("empty", !tasks.length);
    if (!tasks.length) {
      host.textContent = "No tasks match the current filters.";
      announce();
      return;
    }
    const grid = node("div", undefined, "task-grid");
    for (const task of tasks) {
      const id = String(task.id);
      const card = node(
        "article",
        undefined,
        `task-card ${task.priority.toLowerCase()}`,
      );
      card.dataset.taskId = id;
      card.tabIndex = 0;
      card.setAttribute("role", "link");
      card.setAttribute("aria-label", `Open ${task.title}`);
      card.addEventListener("click", (event) => {
        if (event.target.closest(".task-select")) return;
        onOpen(id);
      });
      card.addEventListener("keydown", (event) => {
        if (
          event.target === card &&
          (event.key === "Enter" || event.key === " ")
        ) {
          event.preventDefault();
          onOpen(id);
        }
      });
      const top = node("div", undefined, "task-card-top");
      const check = node("input", undefined, "task-select");
      check.type = "checkbox";
      check.checked = selected.has(id);
      check.setAttribute("aria-label", `Select ${task.title}`);
      check.addEventListener("change", () => {
        if (check.checked) selected.add(id);
        else selected.delete(id);
        announce();
      });
      const badges = node("div", undefined, "task-badges");
      if (overdue(task))
        badges.append(node("span", "Overdue", "task-badge overdue"));
      badges.append(
        node("span", task.status === "DONE" ? "Done" : "To Do", "task-badge"),
        node(
          "span",
          task.priority[0] + task.priority.slice(1).toLowerCase(),
          "task-priority",
        ),
      );
      top.append(check, badges);
      const title = node("h2", task.title, "task-title");
      if (task.status === "DONE") title.classList.add("done-title");
      const details = node("p", excerpt(task.content), "task-excerpt");
      const dates = node("div", undefined, "task-dates");
      const startYear = Number(task.startDate?.slice(0, 4));
      const dueYear = Number(task.dueDate?.slice(0, 4));
      const showYear =
        (startYear && dueYear && startYear !== dueYear) ||
        (startYear && startYear !== new Date().getFullYear()) ||
        (dueYear && dueYear !== new Date().getFullYear());
      dates.append(
        cardDate(task.startDate, "Start", showYear),
        node("span", "→", "task-date-arrow"),
        cardDate(task.dueDate, "Due", showYear),
      );
      dates
        .querySelector(".task-date-arrow")
        .setAttribute("aria-hidden", "true");
      const modified = node("div", undefined, "task-modified");
      const time = node("time", modifiedLabel(task.updatedAt));
      if (Number.isFinite(Date.parse(task.updatedAt)))
        time.dateTime = task.updatedAt;
      modified.append(time);
      card.append(top, dates, title, details, modified);
      grid.append(card);
    }
    host.append(grid);
    announce();
  }
  const timer = window.setInterval(refreshTimes, 60000);
  render();
  return {
    setTasks(next, identity, currentPage) {
      if (identity !== queryIdentity || currentPage !== page)
        selected = new Set();
      queryIdentity = identity;
      page = currentPage;
      tasks = next;
      selected = new Set(
        [...selected].filter((id) =>
          tasks.some((task) => String(task.id) === id),
        ),
      );
      render();
    },
    clearSelection() {
      selected.clear();
      for (const check of host.querySelectorAll(".task-select"))
        check.checked = false;
      announce();
    },
    selectAll(value) {
      selected = new Set(value ? tasks.map((task) => String(task.id)) : []);
      for (const check of host.querySelectorAll(".task-select"))
        check.checked = value;
      announce();
    },
    selection,
    selectedTodoCount() {
      return tasks.filter(
        (task) => selected.has(String(task.id)) && task.status === "TODO",
      ).length;
    },
    clear() {
      tasks = [];
      selected.clear();
      queryIdentity = "";
      page = 1;
      render();
    },
    destroy() {
      window.clearInterval(timer);
    },
  };
}
