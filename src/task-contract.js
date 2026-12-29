const priorities = new Set(["LOW", "MEDIUM", "HIGH"]);
const statuses = new Set(["TODO", "DONE"]);
const lists = new Set(["bullet", "ordered", "checked", "unchecked"]);
const booleanFormats = new Set([
  "bold",
  "italic",
  "underline",
  "blockquote",
  "code-block",
]);
const draftFields = new Set([
  "title",
  "priority",
  "status",
  "startDate",
  "dueDate",
  "content",
]);

export class TaskValidationError extends Error {
  constructor(field, message) {
    super(message);
    this.name = "TaskValidationError";
    this.field = field;
  }
}

export function validateTaskStatus(input) {
  if (
    !record(input) ||
    Object.keys(input).length !== 1 ||
    !statuses.has(input.status)
  ) {
    invalid("status", "invalid status");
  }
  return input.status;
}

function invalid(field, message) {
  throw new TaskValidationError(field, message);
}

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function keysExactly(value, allowed) {
  return Object.keys(value).every((key) => allowed.has(key));
}

function calendarDate(value, field) {
  if (value === null) return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    invalid(field, `${field} must be a YYYY-MM-DD date or null`);
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (
    year < 1000 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    invalid(field, `${field} must be a real calendar date`);
  }
  return value;
}

export function validateTaskContent(content) {
  if (
    !record(content) ||
    !keysExactly(content, new Set(["format", "version", "data"])) ||
    Object.keys(content).length !== 3 ||
    content.format !== "quill-delta" ||
    content.version !== 1 ||
    !record(content.data) ||
    !keysExactly(content.data, new Set(["ops"])) ||
    !Array.isArray(content.data.ops)
  ) {
    invalid("content", "content must be a version 1 Quill Delta");
  }
  const ops = content.data.ops;
  if (ops.length < 1 || ops.length > 2000) {
    invalid("content", "content must contain 1 to 2000 operations");
  }
  let codePoints = 0;
  for (const op of ops) {
    if (
      !record(op) ||
      !keysExactly(op, new Set(["insert", "attributes"])) ||
      !Object.hasOwn(op, "insert")
    ) {
      invalid("content", "content has an invalid operation");
    }
    if (typeof op.insert === "string") {
      if (!op.insert.length || op.insert.includes("\0")) {
        invalid("content", "content has invalid text");
      }
      codePoints += [...op.insert].length;
      if (codePoints > 30000) {
        invalid("content", "content exceeds 30000 text code points");
      }
    } else if (
      !record(op.insert) ||
      Object.keys(op.insert).length !== 1 ||
      op.insert.divider !== true
    ) {
      invalid("content", "content has an unsupported embed");
    }
    if (Object.hasOwn(op, "attributes")) {
      if (!record(op.attributes) || !Object.keys(op.attributes).length) {
        invalid("content", "content has invalid attributes");
      }
      for (const [name, value] of Object.entries(op.attributes)) {
        if (booleanFormats.has(name) && value === true) continue;
        if (name === "header" && [1, 2].includes(value)) continue;
        if (name === "list" && lists.has(value)) continue;
        invalid("content", `content has unsupported attribute ${name}`);
      }
    }
  }
  if (
    typeof ops.at(-1).insert !== "string" ||
    !ops.at(-1).insert.endsWith("\n")
  ) {
    invalid("content", "content must end with a newline");
  }
  if (Buffer.byteLength(JSON.stringify(content), "utf8") > 64 * 1024) {
    invalid("content", "content exceeds 64 KiB");
  }
  return content;
}

// This boundary accepts task fields only. Account IDs, timestamps and task IDs
// must be supplied by the authenticated server path in the next ticket.
export function validateTaskDraft(input) {
  if (!record(input) || !keysExactly(input, draftFields)) {
    invalid("task", "task contains unsupported fields");
  }
  for (const field of draftFields) {
    if (!Object.hasOwn(input, field)) invalid(field, `${field} is required`);
  }
  if (typeof input.title !== "string") invalid("title", "title is required");
  const title = input.title.trim();
  if (!title || [...title].length > 255) {
    invalid("title", "title must contain 1 to 255 characters");
  }
  if (!priorities.has(input.priority)) invalid("priority", "invalid priority");
  validateTaskStatus({ status: input.status });
  const startDate = calendarDate(input.startDate, "startDate");
  const dueDate = calendarDate(input.dueDate, "dueDate");
  if (startDate && dueDate && dueDate < startDate) {
    invalid("dueDate", "dueDate must not precede startDate");
  }
  return {
    title,
    priority: input.priority,
    status: input.status,
    startDate,
    dueDate,
    content: validateTaskContent(input.content),
  };
}
