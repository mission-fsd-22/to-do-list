/* global document */
import { loadQuill, validEditorContent } from "./task-editor.js";

const labels = [
  "",
  "Task name",
  "Priority",
  "Start date",
  "Due date",
  "Actions",
];
const node = (tag, content, className) => {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  if (className) element.className = className;
  return element;
};
const button = (label, action) => {
  const element = node("button", label);
  element.type = "button";
  element.addEventListener("click", action);
  return element;
};

function progress(content) {
  let total = 0;
  let done = 0;
  for (const op of content.data.ops) {
    const kind = op.attributes?.list;
    if (kind !== "checked" && kind !== "unchecked") continue;
    const count =
      typeof op.insert === "string" ? (op.insert.match(/\n/g) || []).length : 0;
    total += count;
    if (kind === "checked") done += count;
  }
  return { total, done };
}

function toggleChecklist(content, index) {
  let current = 0;
  const ops = [];
  for (const op of content.data.ops) {
    if (typeof op.insert !== "string" || !op.insert.includes("\n")) {
      ops.push(op);
      continue;
    }
    for (const part of op.insert.match(/[^\n]+|\n/g) || []) {
      const next = { ...op, insert: part };
      if (
        part === "\n" &&
        ["checked", "unchecked"].includes(op.attributes?.list)
      ) {
        if (current === index)
          next.attributes = {
            ...op.attributes,
            list: op.attributes.list === "checked" ? "unchecked" : "checked",
          };
        current++;
      }
      ops.push(next);
    }
  }
  return { ...content, data: { ops } };
}

export function createTaskList(host, actions) {
  let tasks = [];
  let modes = new Map();
  let revision = 0;

  async function renderPreview(hostElement, task, currentRevision) {
    const safeText = () => {
      hostElement.textContent = task.content.data.ops
        .map((op) => (typeof op.insert === "string" ? op.insert : ""))
        .join("");
    };
    try {
      const Quill = await loadQuill();
      if (revision !== currentRevision || !hostElement.isConnected) return;
      if (!Quill.imports["formats/divider"]) {
        const BlockEmbed = Quill.import("blots/block/embed");
        class Divider extends BlockEmbed {}
        Divider.blotName = "divider";
        Divider.tagName = "HR";
        Quill.register(Divider);
      }
      const quill = new Quill(hostElement, {
        readOnly: true,
        modules: { toolbar: false },
        theme: null,
        formats: [
          "bold",
          "italic",
          "underline",
          "blockquote",
          "code-block",
          "header",
          "list",
          "divider",
        ],
      });
      quill.setContents(task.content.data, "silent");
      hostElement.addEventListener("click", (event) => {
        const item = event.target.closest(".ql-ui")?.parentElement;
        if (!item || !["checked", "unchecked"].includes(item.dataset.list))
          return;
        const items = [
          ...quill.root.querySelectorAll(
            'li[data-list="checked"],li[data-list="unchecked"]',
          ),
        ];
        const index = items.indexOf(item);
        if (index >= 0)
          void actions.onChecklist(task, toggleChecklist(task.content, index));
      });
    } catch {
      if (revision === currentRevision && hostElement.isConnected) safeText();
    }
  }

  function render() {
    const currentRevision = ++revision;
    host.replaceChildren();
    host.classList.toggle("empty", !tasks.length);
    if (!tasks.length) {
      host.textContent = "No tasks match the current filters.";
      return;
    }
    const wrap = node("div", undefined, "table-scroll");
    const table = node("table", undefined, "task-table");
    const head = node("thead");
    const header = node("tr");
    for (const label of labels) header.append(node("th", label));
    head.append(header);
    table.append(head);
    const body = node("tbody");
    table.append(body);
    wrap.append(table);
    host.append(wrap);
    for (const task of tasks) {
      const mode = modes.get(task.id) || "preview";
      const row = node("tr");
      const toggleCell = node("td");
      const toggle = button(mode === "expanded" ? "⌃" : "⌄", () => {
        modes.set(task.id, mode === "expanded" ? "preview" : "expanded");
        render();
      });
      toggle.setAttribute("aria-label", `Toggle details for ${task.title}`);
      toggleCell.append(toggle);
      row.append(toggleCell);
      const name = node("td");
      const line = node("div", undefined, "task-row-name");
      const check = node("input");
      check.type = "checkbox";
      check.checked = task.status === "DONE";
      check.setAttribute("aria-label", `Complete ${task.title}`);
      check.addEventListener("change", () => {
        check.checked = task.status === "DONE";
        void actions.onStatus(task, task.status === "DONE" ? "TODO" : "DONE");
      });
      const title = button(task.title, () => actions.onEdit(task));
      title.className = `tasktitle${check.checked ? " done-title" : ""}`;
      line.append(check, title);
      name.append(line);
      row.append(name);
      const priority = node("td");
      priority.append(node("span", task.priority, `tag ${task.priority}`));
      row.append(
        priority,
        node("td", task.startDate || "—"),
        node("td", task.dueDate || "—"),
      );
      const actionsCell = node("td");
      const controls = node("div", undefined, "table-actions");
      controls.append(button("Edit", () => actions.onEdit(task)));
      const remove = button("×", () => actions.onDelete(task));
      remove.setAttribute("aria-label", `Delete ${task.title}`);
      controls.append(remove);
      actionsCell.append(controls);
      row.append(actionsCell);
      body.append(row);
      const detail = node("tr", undefined, "detail");
      const cell = node("td");
      cell.colSpan = 6;
      const preview = node(
        "div",
        undefined,
        `preview-wrap${mode === "preview" ? " clipped" : ""}`,
      );
      const previewHost = node("div");
      preview.append(previewHost);
      cell.append(preview);
      if (validEditorContent(task.content)) {
        const count = progress(task.content);
        if (count.total)
          cell.append(
            node(
              "small",
              `${count.done}/${count.total} checklist items`,
              "muted",
            ),
          );
        void renderPreview(previewHost, task, currentRevision);
      } else previewHost.textContent = "Unable to display details.";
      cell.append(
        button(mode === "preview" ? "Show full details" : "Show less", () => {
          modes.set(task.id, mode === "preview" ? "expanded" : "preview");
          render();
        }),
      );
      detail.append(cell);
      body.append(detail);
    }
  }

  return {
    setTasks(next) {
      tasks = next;
      modes = new Map(
        [...modes].filter(([id]) => next.some((task) => task.id === id)),
      );
      render();
    },
    clear() {
      tasks = [];
      modes.clear();
      render();
    },
  };
}
