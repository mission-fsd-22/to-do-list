/* global document */
import {
  emptyTaskContent,
  loadTaskQuill,
  taskQuillFormats,
  validTaskContent,
} from "./task-rich-content.js";
const validDate = (value) => {
  if (value === null) return true;
  if (typeof value !== "string") return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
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

function localDay() {
  const date = new Date();
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function displayTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

/** The caller supplies a verified profile and owns saving. */
export function createTaskEditor(host, { onSave, onCancel } = {}) {
  if (typeof onSave !== "function") throw new Error("onSave callback required");
  const dialog = document.createElement("dialog");
  dialog.className = "task-editor-dialog";
  dialog.setAttribute("aria-labelledby", "task-editor-heading");
  dialog.innerHTML = `<form class="task-editor-form" novalidate>
    <div class="task-editor-top"><small id="task-editor-heading">WORKSPACE / TASK DETAILS</small><button type="button" data-action="close" aria-label="Close task editor">✕</button></div>
    <label class="task-editor-title-label" for="task-editor-title">Task title</label><input id="task-editor-title" required maxlength="255" placeholder="Untitled task">
    <div class="task-editor-properties">
      <label for="task-editor-status">Status</label><select id="task-editor-status"><option value="TODO">TODO</option><option value="DONE">DONE</option></select>
      <label for="task-editor-priority">Priority</label><select id="task-editor-priority" required><option value="">Select priority</option><option value="LOW">LOW</option><option value="MEDIUM">MEDIUM</option><option value="HIGH">HIGH</option></select>
      <label for="task-editor-start">Start date</label><input id="task-editor-start" type="date">
      <label for="task-editor-due">Due date</label><input id="task-editor-due" type="date">
      <span class="task-editor-meta-label">Created date</span><span id="task-editor-created"></span>
      <span class="task-editor-meta-label">Modified date</span><span id="task-editor-modified"></span>
      <span class="task-editor-meta-label">Modified by</span><span id="task-editor-author"></span>
    </div><h2>Details</h2>
    <div id="task-editor-ribbon" role="toolbar" aria-label="Text formatting">
      <button type="button" class="ql-bold" title="Bold" aria-label="Bold"></button><button type="button" class="ql-italic" title="Italic" aria-label="Italic"></button><button type="button" class="ql-underline" title="Underline" aria-label="Underline"></button>
      <button type="button" class="ql-header" value="" title="Normal text">Text</button><button type="button" class="ql-header" value="1" title="Heading 1">H1</button><button type="button" class="ql-header" value="2" title="Heading 2">H2</button>
      <button type="button" class="ql-list" value="bullet" title="Bulleted list" aria-label="Bulleted list"></button><button type="button" class="ql-list" value="ordered" title="Numbered list" aria-label="Numbered list"></button><button type="button" class="ql-list" value="check" title="Checklist" aria-label="Checklist"></button>
      <button type="button" class="ql-blockquote" title="Quote" aria-label="Quote"></button><button type="button" class="ql-code-block" title="Code block" aria-label="Code block"></button>
      <button type="button" data-action="divider" title="Divider">― Divider</button><button type="button" data-action="undo" title="Undo">↶</button><button type="button" data-action="redo" title="Redo">↷</button>
    </div><div id="task-editor-content"></div><small>Write freely. Select text to format it, or insert content at the cursor.</small>
    <div class="task-editor-footer"><span id="task-editor-error" class="danger" role="alert"></span><button type="button" data-action="cancel">Cancel</button><button class="primary" type="submit">Save task</button></div>
  </form>`;
  host.append(dialog);
  const get = (id) => dialog.querySelector(`#task-editor-${id}`);
  const form = dialog.querySelector("form");
  const save = dialog.querySelector('[type="submit"]');
  let quill;
  let opener;
  let saving = false;
  let cancelled = false;

  function error(message) {
    get("error").textContent = message || "";
  }
  function close() {
    if (dialog.open) dialog.close();
  }
  dialog.addEventListener("cancel", () => {
    cancelled = true;
  });
  dialog.addEventListener("close", () => {
    if (cancelled) onCancel?.();
    cancelled = false;
    if (opener?.isConnected) opener.focus();
  });
  for (const name of ["cancel", "close"])
    dialog
      .querySelector(`[data-action="${name}"]`)
      .addEventListener("click", () => {
        cancelled = true;
        close();
      });
  dialog
    .querySelector('[data-action="divider"]')
    .addEventListener("click", () => {
      if (!quill) return;
      const position = quill.getSelection(true);
      if (!position) return;
      quill.insertText(position.index, "\n", "user");
      quill.insertEmbed(position.index + 1, "divider", true, "user");
      quill.setSelection(position.index + 2, 0, "silent");
    });
  dialog
    .querySelector('[data-action="undo"]')
    .addEventListener("click", () => quill?.history.undo());
  dialog
    .querySelector('[data-action="redo"]')
    .addEventListener("click", () => quill?.history.redo());

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!quill || saving) return;
    const title = get("title").value.trim();
    const priority = get("priority").value;
    const status = get("status").value;
    const startDate = get("start").value || null;
    const dueDate = get("due").value || null;
    const content = {
      format: "quill-delta",
      version: 1,
      data: { ops: quill.getContents().ops },
    };
    if (!title || [...title].length > 255)
      return error("Title is required (up to 255 characters).");
    if (!["LOW", "MEDIUM", "HIGH"].includes(priority))
      return error("Select a valid priority.");
    if (!["TODO", "DONE"].includes(status))
      return error("Select a valid status.");
    if (!validDate(startDate) || !validDate(dueDate))
      return error("Enter a valid date.");
    if (startDate && dueDate && dueDate < startDate)
      return error("Due date must not precede start date.");
    if (!validTaskContent(content))
      return error("Task details contain unsupported content.");
    error("");
    saving = true;
    save.disabled = true;
    try {
      const result = await onSave?.({
        title,
        priority,
        status,
        startDate,
        dueDate,
        content,
      });
      if (result === false || result?.error)
        error(result?.error || "Task could not be saved.");
      else close();
    } catch (failure) {
      error(failure?.message || "Task could not be saved.");
    } finally {
      saving = false;
      save.disabled = !quill;
    }
  });

  async function open({ mode, task, profile, trigger } = {}) {
    if (!profile?.name || !["create", "edit"].includes(mode))
      throw new Error("Verified profile and mode required");
    if (
      mode === "edit" &&
      (!task ||
        typeof task.title !== "string" ||
        !task.title.trim() ||
        !validDate(task.startDate) ||
        !validDate(task.dueDate) ||
        !validTaskContent(task.content) ||
        !["TODO", "DONE"].includes(task.status) ||
        !["LOW", "MEDIUM", "HIGH"].includes(task.priority))
    )
      throw new Error("Invalid task for edit");
    opener = trigger || document.activeElement;
    form.reset();
    error("");
    get("title").value = task?.title || "";
    get("status").value = task?.status || "TODO";
    get("priority").value = task?.priority || "";
    get("start").value =
      task?.startDate || (mode === "create" ? localDay() : "");
    get("due").value = task?.dueDate || "";
    get("created").textContent = task
      ? displayTime(task.createdAt)
      : "Set on save";
    get("modified").textContent = task
      ? displayTime(task.updatedAt)
      : "Set on save";
    get("author").textContent = task?.modifiedBy || profile.name;
    save.disabled = true;
    dialog.showModal();
    get("title").focus();
    try {
      const Quill = await loadTaskQuill();
      if (!dialog.open) return;
      if (!quill) {
        get("content").replaceChildren();
        quill = new Quill(get("content"), {
          theme: "snow",
          placeholder: "Write your task details here…",
          formats: [...taskQuillFormats],
          modules: {
            toolbar: "#task-editor-ribbon",
            history: { delay: 500, maxStack: 100, userOnly: true },
          },
        });
        quill.root.setAttribute("aria-label", "Task details");
      }
      quill.setContents(
        task?.content?.data || emptyTaskContent().data,
        "silent",
      );
      quill.history.clear();
      save.disabled = false;
    } catch {
      quill = null;
      get("content").textContent =
        "Quill could not load. Reload this page to edit task details.";
      error("Task editor unavailable. Save is disabled.");
      save.disabled = true;
    }
  }

  return { open, close, dialog };
}
