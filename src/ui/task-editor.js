/* global document, window, TextEncoder */

const emptyContent = () => ({
  format: "quill-delta",
  version: 1,
  data: { ops: [{ insert: "\n" }] },
});
const allowedFormats = new Set([
  "bold",
  "italic",
  "underline",
  "blockquote",
  "code-block",
  "header",
  "list",
]);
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

export function validEditorContent(content) {
  if (
    content?.format !== "quill-delta" ||
    content.version !== 1 ||
    !Array.isArray(content.data?.ops) ||
    Object.keys(content).sort().join() !== "data,format,version" ||
    Object.keys(content.data).join() !== "ops"
  )
    return false;
  const ops = content.data.ops;
  if (
    !ops.length ||
    ops.length > 2000 ||
    new TextEncoder().encode(JSON.stringify(content)).length > 64 * 1024
  )
    return false;
  let length = 0;
  for (const op of ops) {
    if (
      !op ||
      typeof op !== "object" ||
      Array.isArray(op) ||
      Object.keys(op).some((key) => !["insert", "attributes"].includes(key))
    )
      return false;
    if (typeof op.insert === "string") {
      if (!op.insert || op.insert.includes("\0")) return false;
      length += [...op.insert].length;
      if (length > 30000) return false;
    } else if (
      !op.insert ||
      Object.keys(op.insert).length !== 1 ||
      op.insert.divider !== true
    )
      return false;
    if (Object.hasOwn(op, "attributes")) {
      if (
        !op.attributes ||
        typeof op.attributes !== "object" ||
        Array.isArray(op.attributes) ||
        !Object.keys(op.attributes).length
      )
        return false;
      for (const [name, value] of Object.entries(op.attributes)) {
        if (!allowedFormats.has(name)) return false;
        if (
          ["bold", "italic", "underline", "blockquote", "code-block"].includes(
            name,
          ) &&
          value === true
        )
          continue;
        if (name === "header" && [1, 2].includes(value)) continue;
        if (
          name === "list" &&
          ["bullet", "ordered", "checked", "unchecked"].includes(value)
        )
          continue;
        return false;
      }
    }
  }
  return (
    typeof ops.at(-1).insert === "string" && ops.at(-1).insert.endsWith("\n")
  );
}

function loadQuillScript() {
  if (window.Quill) return Promise.resolve(window.Quill);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "/vendor/quill/quill.js";
    script.onload = () =>
      window.Quill
        ? resolve(window.Quill)
        : reject(new Error("Quill unavailable"));
    script.onerror = () => reject(new Error("Quill unavailable"));
    document.head.append(script);
  });
}

let quillLoad;
async function loadQuillAssets() {
  if (!document.querySelector("link[data-task-editor-quill]")) {
    await new Promise((resolve, reject) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = "/vendor/quill/quill.snow.css";
      link.dataset.taskEditorQuill = "";
      link.onload = resolve;
      link.onerror = () => {
        link.remove();
        reject(new Error("Quill stylesheet unavailable"));
      };
      document.head.append(link);
    });
  }
  return loadQuillScript();
}

export function loadQuill() {
  quillLoad ||= loadQuillAssets().catch((error) => {
    quillLoad = null;
    throw error;
  });
  return quillLoad;
}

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
    if (!validEditorContent(content))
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
        !validEditorContent(task.content) ||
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
      const Quill = await loadQuill();
      if (!dialog.open) return;
      if (!Quill.imports["formats/divider"]) {
        const BlockEmbed = Quill.import("blots/block/embed");
        class Divider extends BlockEmbed {}
        Divider.blotName = "divider";
        Divider.tagName = "HR";
        Quill.register(Divider);
      }
      if (!quill) {
        get("content").replaceChildren();
        quill = new Quill(get("content"), {
          theme: "snow",
          placeholder: "Write your task details here…",
          formats: [...allowedFormats, "divider"],
          modules: {
            toolbar: "#task-editor-ribbon",
            history: { delay: 500, maxStack: 100, userOnly: true },
          },
        });
        quill.root.setAttribute("aria-label", "Task details");
      }
      quill.setContents(task?.content?.data || emptyContent().data, "silent");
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
