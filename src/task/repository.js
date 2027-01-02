import { discoveryField } from "./discovery-fields.js";
import { newId } from "../identifier.js";

const taskColumns = `
  t.id, t.title, t.priority, t.status,
  DATE_FORMAT(t.start_date, '%Y-%m-%d') AS startDate,
  DATE_FORMAT(t.due_date, '%Y-%m-%d') AS dueDate,
  t.content, t.created_at AS createdAt, t.updated_at AS updatedAt,
  t.completed_at AS completedAt, a.name AS modifiedBy
`;

const taskFrom = `FROM tasks t JOIN accounts a ON a.id = t.modified_by_account_id`;

function taskJson(row) {
  return {
    id: String(row.id),
    title: row.title,
    priority: row.priority,
    status: row.status,
    startDate: row.startDate,
    dueDate: row.dueDate,
    content: row.content,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
    modifiedBy: row.modifiedBy,
  };
}

function completedAtTransition(status) {
  return {
    expression:
      "CASE WHEN ? = 'TODO' THEN NULL WHEN status = 'DONE' THEN completed_at ELSE CURRENT_TIMESTAMP(3) END",
    parameters: [status],
  };
}

async function withConnection(pool, callback) {
  const connection = await pool.getConnection();
  try {
    await connection.query("SET time_zone = '+00:00'");
    return await callback(connection);
  } finally {
    connection.release();
  }
}

async function one(connection, id, accountId) {
  const [rows] = await connection.execute(
    `SELECT ${taskColumns} ${taskFrom} WHERE t.id = ? AND t.account_id = ?`,
    [id, accountId],
  );
  return rows[0] ? taskJson(rows[0]) : null;
}

async function mutate(pool, callback) {
  return withConnection(pool, async (connection) => {
    await connection.beginTransaction();
    try {
      const result = await callback(connection);
      await connection.commit();
      return result;
    } catch (error) {
      try {
        await connection.rollback();
      } catch {
        connection.destroy();
      }
      throw error;
    }
  });
}

const viewPredicates = {
  All: "TRUE",
  Today: "t.status = 'TODO' AND (t.start_date = ? OR t.due_date = ?)",
  Upcoming: "t.status = 'TODO' AND (t.start_date > ? OR t.due_date > ?)",
  "To Do": "t.status = 'TODO'",
  Completed: "t.status = 'DONE'",
  Overdue: "t.status = 'TODO' AND t.due_date < ?",
};
function viewParameters(view, day) {
  if (view === "Today" || view === "Upcoming") return [day, day];
  if (view === "Overdue") return [day];
  return [];
}

function filteredPredicate(accountId, criteria) {
  const parts = ["t.account_id = ?", `(${viewPredicates[criteria.view]})`];
  const dateField = discoveryField(criteria.dateField);
  const values = [
    accountId,
    ...viewParameters(criteria.view, criteria.localDay),
  ];
  if (criteria.search) {
    parts.push("LOWER(t.title) LIKE LOWER(?) ESCAPE '='");
    values.push(
      `%${criteria.search.replace(/[=%_]/g, (match) => `=${match}`)}%`,
    );
  }
  if (criteria.priority) {
    parts.push("t.priority = ?");
    values.push(criteria.priority);
  }
  if (criteria.from) {
    parts.push(`${dateField.column} >= ?`);
    values.push(
      dateField.kind === "timestamp" ? criteria.fromInstant : criteria.from,
    );
  }
  if (criteria.to) {
    parts.push(
      `${dateField.column} ${dateField.kind === "timestamp" ? "<" : "<="} ?`,
    );
    values.push(
      dateField.kind === "timestamp" ? criteria.toExclusive : criteria.to,
    );
  }
  return { sql: parts.join(" AND "), values };
}

function countExpression(view) {
  return `SUM(CASE WHEN ${viewPredicates[view]} THEN 1 ELSE 0 END)`;
}

async function discover(connection, accountId, criteria) {
  const predicate = filteredPredicate(accountId, criteria);
  await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
  await connection.query(
    "START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY",
  );
  try {
    const [countRows] = await connection.execute(
      `SELECT ${countExpression("Today")} AS Today,
       ${countExpression("Upcoming")} AS Upcoming,
       ${countExpression("To Do")} AS ToDo,
       ${countExpression("Completed")} AS Completed,
       ${countExpression("Overdue")} AS Overdue
       FROM tasks t WHERE t.account_id = ?`,
      [
        criteria.localDay,
        criteria.localDay,
        criteria.localDay,
        criteria.localDay,
        criteria.localDay,
        accountId,
      ],
    );
    const [totalRows] = await connection.execute(
      `SELECT COUNT(*) AS total FROM tasks t WHERE ${predicate.sql}`,
      predicate.values,
    );
    const total = Number(totalRows[0].total);
    const page = Math.min(
      criteria.page,
      Math.max(1, Math.ceil(total / criteria.pageSize)),
    );
    const column = discoveryField(criteria.sort).column;
    const direction = criteria.order.toUpperCase();
    const [rows] = await connection.execute(
      `SELECT ${taskColumns} ${taskFrom} WHERE ${predicate.sql}
       ORDER BY ${column} IS NULL ASC, ${column} ${direction}, t.id DESC
       LIMIT ? OFFSET ?`,
      [...predicate.values, criteria.pageSize, (page - 1) * criteria.pageSize],
    );
    await connection.commit();
    const counts = countRows[0];
    return {
      tasks: rows.map(taskJson),
      counts: {
        Today: Number(counts.Today),
        Upcoming: Number(counts.Upcoming),
        "To Do": Number(counts.ToDo),
        Completed: Number(counts.Completed),
        Overdue: Number(counts.Overdue),
      },
      total,
      page,
      pageSize: criteria.pageSize,
    };
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      connection.destroy();
    }
    throw error;
  }
}

export function listTasks(pool, accountId, criteria = null) {
  return withConnection(pool, async (connection) => {
    if (criteria) return discover(connection, accountId, criteria);
    const [rows] = await connection.execute(
      `SELECT ${taskColumns} ${taskFrom} WHERE t.account_id = ? ORDER BY t.updated_at DESC, t.id DESC`,
      [accountId],
    );
    return rows.map(taskJson);
  });
}

export function getTask(pool, id, accountId) {
  return withConnection(pool, (connection) => one(connection, id, accountId));
}

export function createTask(pool, accountId, draft) {
  return mutate(pool, async (connection) => {
    const id = newId();
    await connection.execute(
      `INSERT INTO tasks (id, account_id, modified_by_account_id, title, priority, status,
       start_date, due_date, content, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? = 'DONE' THEN CURRENT_TIMESTAMP(3) ELSE NULL END)`,
      [
        id,
        accountId,
        accountId,
        draft.title,
        draft.priority,
        draft.status,
        draft.startDate,
        draft.dueDate,
        JSON.stringify(draft.content),
        draft.status,
      ],
    );
    return one(connection, id, accountId);
  });
}

export function updateTask(pool, id, accountId, draft) {
  return mutate(pool, async (connection) => {
    const transition = completedAtTransition(draft.status);
    const [result] = await connection.execute(
      `UPDATE tasks SET
       completed_at = ${transition.expression},
       title = ?, priority = ?, status = ?, start_date = ?, due_date = ?, content = ?,
       modified_by_account_id = ?, updated_at = CURRENT_TIMESTAMP(3)
       WHERE id = ? AND account_id = ?`,
      [
        ...transition.parameters,
        draft.title,
        draft.priority,
        draft.status,
        draft.startDate,
        draft.dueDate,
        JSON.stringify(draft.content),
        accountId,
        id,
        accountId,
      ],
    );
    return result.affectedRows ? one(connection, id, accountId) : null;
  });
}

export function setTaskStatus(pool, id, accountId, status) {
  return mutate(pool, async (connection) => {
    const transition = completedAtTransition(status);
    const [result] = await connection.execute(
      `UPDATE tasks SET
       completed_at = ${transition.expression},
       status = ?, modified_by_account_id = ?, updated_at = CURRENT_TIMESTAMP(3)
       WHERE id = ? AND account_id = ?`,
      [...transition.parameters, status, accountId, id, accountId],
    );
    return result.affectedRows ? one(connection, id, accountId) : null;
  });
}

export function deleteTask(pool, id, accountId) {
  return mutate(pool, async (connection) => {
    const [result] = await connection.execute(
      "DELETE FROM tasks WHERE id = ? AND account_id = ?",
      [id, accountId],
    );
    return result.affectedRows === 1;
  });
}

export function deleteAllTasks(pool, accountId) {
  return mutate(pool, async (connection) => {
    await connection.execute("DELETE FROM tasks WHERE account_id = ?", [
      accountId,
    ]);
  });
}

export function deleteSelectedTasks(pool, accountId, ids) {
  return mutate(pool, async (connection) => {
    const placeholders = ids.map(() => "?").join(", ");
    const [result] = await connection.execute(
      `DELETE FROM tasks WHERE account_id = ? AND id IN (${placeholders})`,
      [accountId, ...ids],
    );
    const changedCount = result.affectedRows;
    return { changedCount, skippedCount: ids.length - changedCount };
  });
}

export function setSelectedTasksDone(pool, accountId, ids) {
  return mutate(pool, async (connection) => {
    const placeholders = ids.map(() => "?").join(", ");
    const [result] = await connection.execute(
      `UPDATE tasks SET status = 'DONE', completed_at = CURRENT_TIMESTAMP(3),
       modified_by_account_id = ?, updated_at = CURRENT_TIMESTAMP(3)
       WHERE account_id = ? AND id IN (${placeholders}) AND status = 'TODO'`,
      [accountId, accountId, ...ids],
    );
    const changedCount = result.affectedRows;
    return { changedCount, skippedCount: ids.length - changedCount };
  });
}
