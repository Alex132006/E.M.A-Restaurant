require("dotenv").config();

const { createDatabasePool } = require("../database/pool");
const { hashPassword, normalizeEmail } = require("../accounts");
const { isValidEmail, normalizePhone } = require("../notifications");
const { writeAuditLog } = require("../services/audit-log");

async function createInitialAdmin() {
  const email = normalizeEmail(process.env.FIRST_ADMIN_EMAIL);
  const password = process.env.FIRST_ADMIN_PASSWORD;
  const firstName = process.env.FIRST_ADMIN_FIRST_NAME?.trim();
  const lastName = process.env.FIRST_ADMIN_LAST_NAME?.trim();
  const phone = process.env.FIRST_ADMIN_PHONE?.trim() || null;
  if (!isValidEmail(email) || email.length > 254) {
    throw new Error("FIRST_ADMIN_EMAIL est obligatoire et doit être valide (254 caractères maximum).");
  }
  if (!firstName || firstName.length > 80 || !lastName || lastName.length > 80) {
    throw new Error("FIRST_ADMIN_FIRST_NAME et FIRST_ADMIN_LAST_NAME sont obligatoires (80 caractères maximum).");
  }
  if (phone && (!normalizePhone(phone) || phone.length > 30)) {
    throw new Error("FIRST_ADMIN_PHONE doit être un numéro valide de 30 caractères maximum.");
  }

  const credentials = await hashPassword(password);
  const pool = createDatabasePool();
  try {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [adminRoles] = await connection.execute("SELECT id FROM roles WHERE code = 'ADMIN' FOR UPDATE");
      if (!adminRoles.length) throw new Error("Le rôle ADMIN est absent; appliquez d'abord la migration 002.");
      const [existingAdmins] = await connection.execute(
        `SELECT COUNT(*) AS count
         FROM employees e
         JOIN users u ON u.id = e.user_id
         JOIN employee_roles er ON er.employee_id = e.id
         WHERE er.role_id = ? AND e.status = 'active' AND u.is_active = TRUE`,
        [adminRoles[0].id],
      );
      if (Number(existingAdmins[0].count) > 0) {
        throw new Error("Un administrateur actif existe déjà; le compte initial n'a pas été créé.");
      }
      const [userResult] = await connection.execute(
        `INSERT INTO users (email, password_hash, password_salt, auth_provider)
         VALUES (?, ?, ?, 'password')`,
        [email, credentials.hash, credentials.salt],
      );
      const [employeeResult] = await connection.execute(
        `INSERT INTO employees (user_id, first_name, last_name, phone)
         VALUES (?, ?, ?, ?)`,
        [userResult.insertId, firstName, lastName, phone],
      );
      await connection.execute(
        "INSERT INTO employee_roles (employee_id, role_id) VALUES (?, ?)",
        [employeeResult.insertId, adminRoles[0].id],
      );
      await writeAuditLog(connection, {
        actorType: "system",
        action: "employee.bootstrap.created",
        entityType: "employee",
        entityId: employeeResult.insertId,
        details: { email },
      });
      await connection.commit();
      console.log(`Compte administrateur initial créé : ${email}`);
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } finally {
    await pool.end();
  }
}

createInitialAdmin().catch((error) => {
  console.error("Impossible de créer le compte administrateur initial :", error.message);
  process.exitCode = 1;
});
