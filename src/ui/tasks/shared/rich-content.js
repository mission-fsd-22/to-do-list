/* global document, window, TextEncoder */

// Browser-side shape guard for editing and rendering. The server validates writes independently.
export const emptyTaskContent = () => ({
  format: "quill-delta",
  version: 1,
  data: { ops: [{ insert: "\n" }] },
});

const allowedFormats = [
  "bold",
  "italic",
  "underline",
  "blockquote",
  "code-block",
  "header",
  "list",
];
const allowedFormatNames = new Set(allowedFormats);
export const taskQuillFormats = Object.freeze([...allowedFormats, "divider"]);

export function validTaskContent(content) {
  if (
    !content ||
    typeof content !== "object" ||
    Array.isArray(content) ||
    content.format !== "quill-delta" ||
    content.version !== 1 ||
    !content.data ||
    typeof content.data !== "object" ||
    Array.isArray(content.data) ||
    !Array.isArray(content.data.ops) ||
    Object.keys(content).sort().join() !== "data,format,version" ||
    Object.keys(content.data).join() !== "ops"
  )
    return false;
  const ops = content.data.ops;
  if (!ops.length || ops.length > 2000) return false;
  let encoded;
  try {
    encoded = JSON.stringify(content);
  } catch {
    return false;
  }
  if (!encoded || new TextEncoder().encode(encoded).length > 64 * 1024)
    return false;
  let length = 0;
  for (const op of ops) {
    if (
      !op ||
      typeof op !== "object" ||
      Array.isArray(op) ||
      !Object.hasOwn(op, "insert") ||
      Object.keys(op).some((key) => !["insert", "attributes"].includes(key))
    )
      return false;
    if (typeof op.insert === "string") {
      if (!op.insert || op.insert.includes("\0")) return false;
      length += [...op.insert].length;
      if (length > 30000) return false;
    } else if (
      !op.insert ||
      typeof op.insert !== "object" ||
      Array.isArray(op.insert) ||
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
        if (!allowedFormatNames.has(name)) return false;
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

let quillLoad;

/** Load local assets and register the task Divider once for both consumers. Reject on asset failure so callers can show their own failure UI. */
export function loadTaskQuill() {
  quillLoad ||= loadQuillAssets()
    .then((Quill) => {
      if (!Quill.imports["formats/divider"]) {
        const BlockEmbed = Quill.import("blots/block/embed");
        class Divider extends BlockEmbed {}
        Divider.blotName = "divider";
        Divider.tagName = "HR";
        Quill.register(Divider);
      }
      return Quill;
    })
    .catch((error) => {
      quillLoad = null;
      throw error;
    });
  return quillLoad;
}
