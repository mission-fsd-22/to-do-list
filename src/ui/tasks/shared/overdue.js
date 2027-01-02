import { localDay } from "./local-calendar.js";

export function isOverdue(task) {
  return task.status === "TODO" && !!task.dueDate && task.dueDate < localDay();
}
