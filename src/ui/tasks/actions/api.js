/* global URLSearchParams */
import { requestJson } from "../../shared/json-transport.js";
import { localDay, localMidnight } from "../shared/local-calendar.js";

export function discoveryPath(query) {
  const params = new URLSearchParams({
    localDay: localDay(),
    view: query.view,
    sort: query.sort,
    order: query.order,
    page: String(query.page),
    pageSize: String(query.pageSize),
  });
  if (query.search) params.set("search", query.search);
  if (query.priority) params.set("priority", query.priority);
  if (query.from || query.to) {
    params.set("dateField", query.dateField);
    if (query.from) params.set("from", query.from);
    if (query.to) params.set("to", query.to);
    if (query.dateField.endsWith("At")) {
      if (query.from) params.set("fromInstant", localMidnight(query.from));
      if (query.to) params.set("toExclusive", localMidnight(query.to, true));
    }
  }
  return `/api/tasks?${params}`;
}

export const taskRequest = (path, options) => requestJson(path, options);
