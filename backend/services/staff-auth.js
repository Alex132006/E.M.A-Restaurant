const crypto = require("node:crypto");
const { hashToken } = require("../accounts");
const { writeAuditLog } = require("./audit-log");

const SESSION_DURATION_MS = 8 * 60 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 5;

function getLoginIdentifier(email, ipAddress) {
  const secret = process.env.AUTH_HASH_SECRET;
  if (typeof secret !== "string" || Buffer.byteLength(secret) < 32) {
    throw new Error("AUTH_HASH_SECRET doit contenir au moins 32 caractères.");
  }
  return crypto.createHmac("sha256", secret).update(`${email}\n${ipAddress}`).digest("hex");
}

async function startLoginAttempt(pool, identifierHash) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      `INSERT IGNORE INTO auth_login_attempts
         (identifier_hash, failed_attempts, window_started_at)
       VALUES (?, 0, CURRENT_TIMESTAMP)`,
      [identifierHash],
    );
    const [rows] = await connection.execute(
      `SELECT failed_attempts,
              window_started_at < DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 15 MINUTE) AS window_expired,
              locked_until > CURRENT_TIMESTAMP AS is_locked
       FROM auth_login_attempts WHERE identifier_hash = ? FOR UPDATE`,
      [identifierHash],
    );
    const attempt = rows[0];
    if (Boolean(attempt.is_locked)) {
      await connection.commit();
      return { blocked: true };
    }

    const expired = Boolean(attempt.window_expired);
    if (expired) {
      await connection.execute(
        `UPDATE auth_login_attempts
         SET failed_attempts = 0, window_started_at = CURRENT_TIMESTAMP,
             locked_until = NULL, updated_at = CURRENT_TIMESTAMP
         WHERE identifier_hash = ?`,
        [identifierHash],
      );
    }
    await connection.commit();
    return { blocked: false };
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function recordFailedLoginAttempt(pool, identifierHash) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      `INSERT IGNORE INTO auth_login_attempts
         (identifier_hash, failed_attempts, window_started_at)
       VALUES (?, 0, CURRENT_TIMESTAMP)`,
      [identifierHash],
    );
    const [rows] = await connection.execute(
      `SELECT failed_attempts,
              window_started_at < DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 15 MINUTE) AS window_expired
       FROM auth_login_attempts WHERE identifier_hash = ? FOR UPDATE`,
      [identifierHash],
    );
    const expired = Boolean(rows[0].window_expired);
    const nextCount = (expired ? 0 : Number(rows[0].failed_attempts)) + 1;
    await connection.execute(
      `UPDATE auth_login_attempts
       SET failed_attempts = ?,
           window_started_at = IF(?, CURRENT_TIMESTAMP, window_started_at),
           locked_until = IF(? >= ?, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 15 MINUTE), NULL),
           updated_at = CURRENT_TIMESTAMP
       WHERE identifier_hash = ?`,
      [nextCount, expired, nextCount, MAX_LOGIN_ATTEMPTS, identifierHash],
    );
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function clearLoginAttempts(pool, identifierHash) {
  await pool.execute("DELETE FROM auth_login_attempts WHERE identifier_hash = ?", [identifierHash]);
}

async function issueEmployeeSession(pool, userId) {
  const token = crypto.randomBytes(32).toString("hex");
  await pool.execute(
    `INSERT INTO sessions (token_hash, user_id, expires_at)
     VALUES (?, ?, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 8 HOUR))`,
    [hashToken(token), userId],
  );
  return token;
}

async function recordLoginResult(pool, { success, userId, identifierHash, ipHash }) {
  if (success) await clearLoginAttempts(pool, identifierHash);
  else await recordFailedLoginAttempt(pool, identifierHash);
  await writeAuditLog(pool, {
    actorUserId: userId,
    actorType: success ? "employee" : "system",
    action: success ? "staff.login.succeeded" : "staff.login.failed",
    entityType: "authentication",
    entityId: userId,
    details: { identifierHash },
    ipHash,
  });
}

module.exports = {
  clearLoginAttempts,
  getLoginIdentifier,
  issueEmployeeSession,
  recordFailedLoginAttempt,
  recordLoginResult,
  startLoginAttempt,
  SESSION_DURATION_MS,
};
