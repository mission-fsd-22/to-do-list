const fields = Object.freeze({
  startDate: Object.freeze({
    column: "t.start_date",
    kind: "date",
    sortable: true,
  }),
  dueDate: Object.freeze({
    column: "t.due_date",
    kind: "date",
    sortable: true,
  }),
  createdAt: Object.freeze({
    column: "t.created_at",
    kind: "timestamp",
    sortable: true,
  }),
  modifiedAt: Object.freeze({
    column: "t.updated_at",
    kind: "timestamp",
    sortable: true,
  }),
  completedAt: Object.freeze({
    column: "t.completed_at",
    kind: "timestamp",
    sortable: true,
  }),
  title: Object.freeze({ column: "t.title", kind: "text", sortable: true }),
  priority: Object.freeze({
    column: "FIELD(t.priority, 'LOW', 'MEDIUM', 'HIGH')",
    kind: "priority",
    sortable: true,
  }),
});

export function discoveryField(key) {
  return Object.hasOwn(fields, key) ? fields[key] : null;
}
