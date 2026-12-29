import { TaskValidationError } from "./task-contract.js";

const allowed = new Set([
  "localDay",
  "view",
  "search",
  "priority",
  "dateField",
  "from",
  "to",
  "fromInstant",
  "toExclusive",
  "sort",
  "order",
  "page",
  "pageSize",
]);
const views = new Set([
  "All",
  "Today",
  "Upcoming",
  "To Do",
  "Completed",
  "Overdue",
]);
const dateFields = new Set([
  "startDate",
  "dueDate",
  "createdAt",
  "modifiedAt",
  "completedAt",
]);
const sorts = new Set([
  "modifiedAt",
  "createdAt",
  "startDate",
  "dueDate",
  "completedAt",
  "title",
  "priority",
]);

function calendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  if (year < 1000 || month < 1 || month > 12) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= days[month - 1];
}

function instant(value) {
  return (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

function positiveInteger(value, field) {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new TaskValidationError(field);
  }
  return Number(value);
}

export function validateDiscoveryQuery(originalUrl) {
  const params = new URL(originalUrl, "http://localhost").searchParams;
  if (params.size === 0) return null;
  for (const [key] of params) {
    if (!allowed.has(key) || params.getAll(key).length !== 1) {
      throw new TaskValidationError(key);
    }
  }
  const get = (key) => params.get(key) ?? "";
  const localDay = get("localDay");
  if (!calendarDate(localDay)) throw new TaskValidationError("localDay");
  const view = params.has("view") ? get("view") : "All";
  if (!views.has(view)) throw new TaskValidationError("view");
  const search = get("search");
  if ([...search].length > 255) throw new TaskValidationError("search");
  const priority = get("priority");
  if (priority && !["LOW", "MEDIUM", "HIGH"].includes(priority))
    throw new TaskValidationError("priority");
  const dateField = params.has("dateField") ? get("dateField") : "startDate";
  if (!dateFields.has(dateField)) throw new TaskValidationError("dateField");
  const from = get("from");
  const to = get("to");
  if (from && !calendarDate(from)) throw new TaskValidationError("from");
  if (to && !calendarDate(to)) throw new TaskValidationError("to");
  if (from && to && from > to) throw new TaskValidationError("to");
  const fromInstant = get("fromInstant");
  const toExclusive = get("toExclusive");
  const timestampField = dateField.endsWith("At");
  if (
    timestampField
      ? Boolean(from) !== params.has("fromInstant")
      : params.has("fromInstant")
  ) {
    throw new TaskValidationError("fromInstant");
  }
  if (
    timestampField
      ? Boolean(to) !== params.has("toExclusive")
      : params.has("toExclusive")
  ) {
    throw new TaskValidationError("toExclusive");
  }
  if (fromInstant && !instant(fromInstant))
    throw new TaskValidationError("fromInstant");
  if (toExclusive && !instant(toExclusive))
    throw new TaskValidationError("toExclusive");
  if (fromInstant && toExclusive && fromInstant >= toExclusive) {
    throw new TaskValidationError("toExclusive");
  }
  const sort = params.has("sort") ? get("sort") : "modifiedAt";
  if (!sorts.has(sort)) throw new TaskValidationError("sort");
  const order = params.has("order") ? get("order") : "desc";
  if (!["asc", "desc"].includes(order)) throw new TaskValidationError("order");
  const page = params.has("page") ? positiveInteger(get("page"), "page") : 1;
  const pageSize = params.has("pageSize")
    ? positiveInteger(get("pageSize"), "pageSize")
    : 10;
  if (![10, 25, 50].includes(pageSize))
    throw new TaskValidationError("pageSize");
  return {
    localDay,
    view,
    search,
    priority,
    dateField,
    from,
    to,
    fromInstant,
    toExclusive,
    sort,
    order,
    page,
    pageSize,
  };
}
