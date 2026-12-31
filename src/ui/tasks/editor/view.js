/* global document */
import {
  emptyTaskContent,
  loadTaskQuill,
  taskQuillFormats,
  validTaskContent,
} from "../shared/rich-content.js";
import { localDay } from "../shared/local-calendar.js";

const time = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : `${date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })} · ${date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false })}`;
};
const dateValid = (value) => {
  if (value === null) return true;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    year >= 1000 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
};
const meta = (label, id) =>
  `<div class="task-field"><span class="task-field-label">${label}</span><span id="task-editor-${id}"></span></div>`;
const toolbar = `<div id="task-editor-ribbon" role="toolbar" aria-label="Text formatting">
  <button type="button" class="ql-bold" title="Bold" aria-label="Bold"></button><button type="button" class="ql-italic" title="Italic" aria-label="Italic"></button><button type="button" class="ql-underline" title="Underline" aria-label="Underline"></button>
  <button type="button" class="ql-header" value="" title="Normal text">Text</button><button type="button" class="ql-header" value="1" title="Heading 1">H1</button><button type="button" class="ql-header" value="2" title="Heading 2">H2</button>
  <button type="button" class="ql-list" value="bullet" title="Bulleted list" aria-label="Bulleted list"></button><button type="button" class="ql-list" value="ordered" title="Numbered list" aria-label="Numbered list"></button><button type="button" class="ql-list" value="check" title="Checklist" aria-label="Checklist"></button>
  <button type="button" class="ql-blockquote" title="Quote" aria-label="Quote"></button><button type="button" class="ql-code-block" title="Code block" aria-label="Code block"></button>
  <button type="button" data-action="divider" title="Divider">― Divider</button><button type="button" data-action="undo" title="Undo">↶</button><button type="button" data-action="redo" title="Redo">↷</button>
</div>`;

export function createTaskEditor(
  host,
  { onSave, onCancel, onBack, onEdit, onStatus, onDelete },
) {
  const get = (id) => host.querySelector(`#task-editor-${id}`);
  let quill = null;
  let initialFields = null;
  let initialContent = null;
  let saving = false;
  let epoch = 0;
  let mode = null;
  function clear() {
    epoch++;
    quill = null;
    initialFields = null;
    initialContent = null;
    saving = false;
    mode = null;
    host.replaceChildren();
  }
  function fail(message) {
    if (get("error")) get("error").textContent = message || "";
  }
  function draft() {
    return {
      title: get("title").value,
      priority: get("priority").value,
      startDate: get("start").value || null,
      dueDate: get("due").value || null,
      content: quill
        ? {
            format: "quill-delta",
            version: 1,
            data: { ops: quill.getContents().ops },
          }
        : null,
    };
  }
  function fieldsSnapshot() {
    return JSON.stringify({
      title: get("title").value,
      priority: get("priority").value,
      startDate: get("start").value || null,
      dueDate: get("due").value || null,
    });
  }
  function isDirty() {
    return (
      !!initialFields &&
      (fieldsSnapshot() !== initialFields ||
        (!!quill && JSON.stringify(quill.getContents().ops) !== initialContent))
    );
  }
  function isSaving() {
    return saving;
  }
  function setMetadata(task, profile) {
    get("created").textContent = task ? time(task.createdAt) : "Set on save";
    get("modified").textContent = task ? time(task.updatedAt) : "Set on save";
    get("author").textContent = task?.modifiedBy || profile.name;
    if (get("mobile-created")) {
      get("mobile-created").textContent = get("created").textContent;
      get("mobile-modified").textContent = get("modified").textContent;
      get("mobile-author").textContent = get("author").textContent;
    }
  }
  async function rich(task, readOnly, current) {
    try {
      const Quill = await loadTaskQuill();
      if (current !== epoch) return;
      quill = new Quill(get("content"), {
        theme: "snow",
        readOnly,
        formats: [...taskQuillFormats],
        placeholder: "Write your task details here…",
        modules: readOnly
          ? { toolbar: false }
          : {
              toolbar: "#task-editor-ribbon",
              history: { delay: 500, maxStack: 100, userOnly: true },
            },
      });
      quill.root.setAttribute("aria-label", "Task details");
      quill.setContents(
        task?.content?.data || emptyTaskContent().data,
        "silent",
      );
      quill.history?.clear();
      if (readOnly) {
        quill.enable(false);
        quill.root.tabIndex = -1;
      } else {
        initialContent = JSON.stringify(quill.getContents().ops);
        get("save").disabled = false;
      }
    } catch {
      if (current !== epoch) return;
      quill = null;
      get("content").textContent =
        "Quill could not load. Reload this page to view or edit task details.";
      fail(
        readOnly
          ? "Task details unavailable."
          : "Task editor unavailable. Save is disabled.",
      );
      if (!readOnly) get("save").disabled = true;
    }
  }
  function wireToolbar() {
    host
      .querySelector('[data-action="divider"]')
      .addEventListener("click", () => {
        const position = quill?.getSelection(true);
        if (!position) return;
        quill.insertText(position.index, "\n", "user");
        quill.insertEmbed(position.index + 1, "divider", true, "user");
        quill.setSelection(position.index + 2, 0, "silent");
      });
    host
      .querySelector('[data-action="undo"]')
      .addEventListener("click", () => quill?.history.undo());
    host
      .querySelector('[data-action="redo"]')
      .addEventListener("click", () => quill?.history.redo());
  }
  async function showForm(nextMode, task, profile) {
    clear();
    mode = nextMode;
    const current = epoch;
    host.innerHTML = `<section class="task-route" aria-label="Task form"><div class="task-route-top"><small>WORKSPACE / TASK DETAILS</small></div>
      <form id="task-editor-form" novalidate><label class="sr-only" for="task-editor-title">Task title</label><input id="task-editor-title" required maxlength="255" placeholder="Untitled task">
      <div class="task-route-properties">
        <div class="task-field"><label for="task-editor-priority">Priority</label><select id="task-editor-priority" required><option value="">Select priority</option><option value="LOW">LOW</option><option value="MEDIUM">MEDIUM</option><option value="HIGH">HIGH</option></select></div>
        <div class="task-field"><label for="task-editor-start">Start date</label><input id="task-editor-start" type="date"></div>
        <div class="task-field"><label for="task-editor-due">Due date</label><input id="task-editor-due" type="date"></div>
        ${meta("Created date", "created")}${meta("Modified date", "modified")}${meta("Modified by", "author")}
      </div><h2>Details</h2>${toolbar}<div id="task-editor-content"></div><small>Write freely. Select text to format it, or insert content at the cursor.</small>
      <div class="task-mobile-meta">${meta("Created date", "mobile-created")}${meta("Modified date", "mobile-modified")}${meta("Modified by", "mobile-author")}</div>
      <div class="task-route-footer"><span id="task-editor-error" class="danger" role="alert"></span><button type="button" id="task-editor-cancel">Cancel</button><button class="primary" id="task-editor-save" type="submit" disabled>${nextMode === "edit" ? "Save changes" : "Create task"}</button></div>
      </form></section>`;
    host.querySelector(".task-route").dataset.mode = nextMode;
    host.querySelector(".task-route-top small").textContent =
      `WORKSPACE / TASK DETAILS / ${nextMode === "edit" ? "EDIT" : "NEW"}`;
    get("title").value = task?.title || "";
    get("priority").value = task?.priority || "";
    get("start").value =
      task?.startDate || (nextMode === "create" ? localDay() : "");
    get("due").value = task?.dueDate || "";
    initialFields = fieldsSnapshot();
    initialContent = JSON.stringify(
      (task?.content || emptyTaskContent()).data.ops,
    );
    setMetadata(task, profile);
    get("cancel").addEventListener("click", onCancel);
    wireToolbar();
    get("form").addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!quill || saving) return;
      const value = draft();
      value.title = value.title.trim();
      if (!value.title || [...value.title].length > 255)
        return fail("Title is required (up to 255 characters).");
      if (!["LOW", "MEDIUM", "HIGH"].includes(value.priority))
        return fail("Select a valid priority.");
      if (!dateValid(value.startDate) || !dateValid(value.dueDate))
        return fail("Enter a valid date.");
      if (value.startDate && value.dueDate && value.dueDate < value.startDate)
        return fail("Due date must not precede start date.");
      if (!validTaskContent(value.content))
        return fail("Task details contain unsupported content.");
      fail("");
      saving = true;
      get("save").disabled = true;
      try {
        const result = await onSave({
          ...value,
          ...(mode === "create" ? { status: "TODO" } : {}),
        });
        if (current === epoch && result?.error) fail(result.error);
      } catch {
        if (current === epoch) fail("Task could not be saved.");
      } finally {
        if (current === epoch) {
          saving = false;
          get("save").disabled = !quill;
        }
      }
    });
    get("title").focus();
    await rich(task, false, current);
  }
  async function showDetail(task, profile) {
    clear();
    const current = epoch;
    if (!validTaskContent(task.content))
      throw new Error("Invalid task content");
    host.innerHTML = `<section class="task-route task-detail" aria-label="Task detail"><div class="task-route-top"><small>WORKSPACE / TASK DETAILS</small></div><h2 id="task-editor-detail-title"></h2>
      <div class="task-detail-badges"><span id="task-editor-status-value"></span><span id="task-editor-priority-value"></span></div>
      <div class="task-route-properties">${meta("Priority", "priority-detail")}${meta("Start date", "start-value")}${meta("Due date", "due-value")}${meta("Created date", "created")}${meta("Modified date", "modified")}${meta("Modified by", "author")}</div>
      <h2>Details</h2><div id="task-editor-content"></div><span id="task-editor-error" class="danger" role="alert"></span>
      <div class="task-mobile-meta">${meta("Created date", "mobile-created")}${meta("Modified date", "mobile-modified")}${meta("Modified by", "mobile-author")}</div>
      <div class="task-route-footer"><button type="button" id="task-editor-back">Back to tasks</button><button type="button" id="task-editor-edit">Edit</button><button type="button" class="danger" id="task-editor-delete">Delete</button><button type="button" class="primary" id="task-editor-status"></button></div></section>`;
    get("detail-title").textContent = task.title;
    get("status-value").textContent = task.status === "DONE" ? "Done" : "To Do";
    get("priority-value").textContent =
      task.priority[0] + task.priority.slice(1).toLowerCase();
    get("priority-value").classList.add(task.priority.toLowerCase());
    if (task.status === "TODO" && task.dueDate && task.dueDate < localDay()) {
      const badge = document.createElement("span");
      badge.className = "overdue";
      badge.textContent = "Overdue";
      get("status-value").before(badge);
    }
    get("priority-detail").textContent = get("priority-value").textContent;
    const friendlyDate = (value) =>
      value
        ? new Date(`${value}T12:00:00`).toLocaleDateString("en-GB", {
            day: "numeric",
            month: "long",
            year: "numeric",
          })
        : "—";
    get("start-value").textContent = friendlyDate(task.startDate);
    get("due-value").textContent = friendlyDate(task.dueDate);
    setMetadata(task, profile);
    get("back").addEventListener("click", onBack);
    get("edit").addEventListener("click", onEdit);
    get("delete").addEventListener("click", async (event) => {
      const button = event.currentTarget;
      fail("");
      try {
        const result = await onDelete(button);
        if (current === epoch && result?.error) fail(result.error);
      } catch {
        if (current === epoch) fail("Tasks could not be deleted. Try again.");
      }
    });
    const button = get("status");
    button.textContent = task.status === "DONE" ? "Move to To Do" : "Done";
    button.addEventListener("click", async () => {
      button.disabled = true;
      fail("");
      try {
        const result = await onStatus(task.status === "DONE" ? "TODO" : "DONE");
        if (current === epoch && result?.error) fail(result.error);
      } catch {
        if (current === epoch) fail("Task status could not be changed.");
      } finally {
        if (current === epoch) button.disabled = false;
      }
    });
    get("back").focus();
    await rich(task, true, current);
  }
  return { showForm, showDetail, clear, isDirty, isSaving, fail };
}
