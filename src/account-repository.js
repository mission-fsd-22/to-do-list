export async function createAccount(pool, account, passwordHash) {
  const connection = await pool.getConnection();
  let reusable = true;
  try {
    await connection.beginTransaction();
    await connection.execute(
      "INSERT INTO accounts (email_normalized, name, job_title, password_hash) VALUES (?, ?, ?, ?)",
      [account.email, account.name, account.jobTitle, passwordHash],
    );
    const [rows] = await connection.execute(
      "SELECT id FROM accounts WHERE email_normalized = ?",
      [account.email],
    );
    const profile = {
      id: String(rows[0].id),
      email: account.email,
      name: account.name,
      jobTitle: account.jobTitle,
      theme: "light",
    };
    await connection.commit();
    return profile;
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      connection.destroy();
      reusable = false;
    }
    throw error;
  } finally {
    if (reusable) connection.release();
  }
}

export async function findCredentials(pool, email) {
  const [rows] = await pool.execute(
    "SELECT id, password_hash FROM accounts WHERE email_normalized = ?",
    [email],
  );
  return rows[0] || null;
}

export async function createSession(pool, hash, accountId) {
  await pool.execute(
    "INSERT INTO sessions (token_hash, account_id, expires_at) VALUES (?, ?, DATE_ADD(CURRENT_TIMESTAMP(3), INTERVAL 7 DAY))",
    [hash, accountId],
  );
}

export async function findSessionProfile(pool, hash) {
  const [rows] = await pool.execute(
    "SELECT a.id, a.email_normalized AS email, a.name, a.job_title AS jobTitle, a.theme FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > CURRENT_TIMESTAMP(3)",
    [hash],
  );
  const row = rows[0];
  return row
    ? {
        id: String(row.id),
        email: row.email,
        name: row.name,
        jobTitle: row.jobTitle,
        theme: row.theme,
      }
    : null;
}

async function updateProfile(pool, accountId, sql, values) {
  const connection = await pool.getConnection();
  let reusable = true;
  try {
    await connection.beginTransaction();
    await connection.execute(sql, [...values, accountId]);
    const [rows] = await connection.execute(
      "SELECT id, email_normalized AS email, name, job_title AS jobTitle, theme FROM accounts WHERE id = ?",
      [accountId],
    );
    const row = rows[0];
    if (!row) throw new Error("Account missing");
    await connection.commit();
    return {
      id: String(row.id),
      email: row.email,
      name: row.name,
      jobTitle: row.jobTitle,
      theme: row.theme,
    };
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      connection.destroy();
      reusable = false;
    }
    throw error;
  } finally {
    if (reusable) connection.release();
  }
}

export function changeProfile(pool, accountId, profile) {
  return updateProfile(
    pool,
    accountId,
    "UPDATE accounts SET name = ?, job_title = ? WHERE id = ?",
    [profile.name, profile.jobTitle],
  );
}

export function changeTheme(pool, accountId, theme) {
  return updateProfile(
    pool,
    accountId,
    "UPDATE accounts SET theme = ? WHERE id = ?",
    [theme],
  );
}

export async function revokeSession(pool, hash) {
  const [result] = await pool.execute(
    "UPDATE sessions SET revoked_at = CURRENT_TIMESTAMP(3) WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP(3)",
    [hash],
  );
  return result.affectedRows === 1;
}
