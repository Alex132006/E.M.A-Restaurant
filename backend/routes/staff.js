const {
  hashPassword,
  hashToken,
  normalizeEmail,
  verifyPassword,
} = require("../accounts");
const { isValidEmail, normalizePhone } = require("../notifications");
const {
  clearEmployeeCookie,
  readEmployeeToken,
  requireEmployeeSession,
  requirePermission,
  setEmployeeCookie,
} = require("../middleware/employee-auth");
const { writeAuditLog } = require("../services/audit-log");
const {
  clearLoginAttempts,
  getLoginIdentifier,
  issueEmployeeSession,
  recordLoginResult,
  SESSION_DURATION_MS,
  startLoginAttempt,
} = require("../services/staff-auth");

function normalizeName(value, field) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > 80) {
    throw new Error(`${field} est obligatoire et limité à 80 caractères.`);
  }
  return value.trim();
}

function validateRoleCodes(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 7) {
    throw new Error("Attribuez au moins un rôle employé valide.");
  }
  const codes = [...new Set(value)];
  if (codes.some((code) => typeof code !== "string" || !/^(ADMIN|MANAGER|KITCHEN|WAITER|DELIVERY|CASHIER|STOCK_MANAGER)$/.test(code))) {
    throw new Error("Un ou plusieurs rôles employés sont invalides.");
  }
  return codes;
}

async function resolveRoleIds(executor, codes) {
  const [roles] = await executor.execute("SELECT id, code FROM roles WHERE code IN (?)", [codes]);
  if (roles.length !== codes.length) throw new Error("Un ou plusieurs rôles n'existent pas.");
  return roles;
}

async function ensureAssignableRoles(executor, req, roleCodes) {
  if (req.staff?.roles?.includes("ADMIN") || req.staff?.legacyAdmin) return;
  if (roleCodes.includes("ADMIN")) {
    const error = new Error("Seul un administrateur peut attribuer le rôle ADMIN.");
    error.status = 403;
    throw error;
  }
  const [grants] = await executor.execute(
    `SELECT DISTINCT p.code
     FROM role_permissions rp
     JOIN roles r ON r.id = rp.role_id
     JOIN permissions p ON p.id = rp.permission_id
     WHERE r.code IN (?)`,
    [roleCodes],
  );
  const actorPermissions = new Set(req.staff?.permissions || []);
  const exceedingPermission = grants.find((grant) => !actorPermissions.has(grant.code));
  if (exceedingPermission) {
    const error = new Error("Vous ne pouvez pas attribuer un rôle disposant de permissions supérieures aux vôtres.");
    error.status = 403;
    throw error;
  }
}

async function ensureTargetRolesManageable(executor, req, employeeId) {
  if (req.staff?.roles?.includes("ADMIN") || req.staff?.legacyAdmin) return;
  const [grants] = await executor.execute(
    `SELECT DISTINCT p.code
     FROM employee_roles er
     JOIN role_permissions rp ON rp.role_id = er.role_id
     JOIN permissions p ON p.id = rp.permission_id
     WHERE er.employee_id = ?`,
    [employeeId],
  );
  const actorPermissions = new Set(req.staff?.permissions || []);
  if (grants.some((grant) => !actorPermissions.has(grant.code))) {
    const error = new Error("Vous ne pouvez pas modifier un compte disposant de permissions supérieures aux vôtres.");
    error.status = 403;
    throw error;
  }
}

function actorDetails(req) {
  return {
    actorUserId: req.staff?.userId || null,
    actorType: req.staff?.legacyAdmin ? "legacy_admin" : "employee",
    ipHash: hashToken(req.ip || ""),
  };
}

function handleMutationError(res, error, label) {
  if (error.status === 403) return res.status(403).json({ message: error.message });
  if (error.code === "ER_DUP_ENTRY") {
    return res.status(409).json({ message: "Cette adresse e-mail ou ce code employé est déjà utilisé." });
  }
  if (error.message && !error.code) return res.status(400).json({ message: error.message });
  console.error(label, error);
  return res.status(503).json({ message: "L'opération n'a pas pu être terminée." });
}

function registerStaffRoutes(app, { pool, authenticateAdmin }) {
  const requireStaff = requireEmployeeSession(pool);

  app.post("/api/staff/auth/login", async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;
    if (!isValidEmail(email) || email.length > 254 || typeof password !== "string" || password.length > 128) {
      return res.status(400).json({ message: "Adresse e-mail ou mot de passe invalide." });
    }

    try {
      const identifierHash = getLoginIdentifier(email, req.ip || "");
      const attempt = await startLoginAttempt(pool, identifierHash);
      if (attempt.blocked) {
        return res.status(429).json({ message: "Trop de tentatives. Réessayez dans 15 minutes." });
      }

      const [rows] = await pool.execute(
        `SELECT u.id, u.email, u.password_hash, u.password_salt,
                e.id AS employeeId, e.first_name AS firstName, e.last_name AS lastName
         FROM users u
         JOIN employees e ON e.user_id = u.id
         WHERE u.email = ? AND u.is_active = TRUE AND e.status = 'active'`,
        [email],
      );
      const employee = rows[0];
      const valid = employee && await verifyPassword(password, employee.password_salt, employee.password_hash);
      if (!valid) {
        await recordLoginResult(pool, {
          success: false,
          userId: null,
          identifierHash,
          ipHash: hashToken(req.ip || ""),
        });
        return res.status(401).json({ message: "Adresse e-mail ou mot de passe incorrect." });
      }

      const [grants] = await pool.execute(
        `SELECT DISTINCT r.code AS roleCode, p.code AS permissionCode
         FROM employee_roles er
         JOIN roles r ON r.id = er.role_id
         LEFT JOIN role_permissions rp ON rp.role_id = r.id
         LEFT JOIN permissions p ON p.id = rp.permission_id
         WHERE er.employee_id = ?`,
        [employee.employeeId],
      );
      const roles = [...new Set(grants.map((grant) => grant.roleCode))];
      if (!roles.length) {
        return res.status(403).json({ message: "Aucun rôle n'est attribué à ce compte." });
      }
      const token = await issueEmployeeSession(pool, employee.id);
      await recordLoginResult(pool, {
        success: true,
        userId: employee.id,
        identifierHash,
        ipHash: hashToken(req.ip || ""),
      });
      setEmployeeCookie(res, token, Math.floor(SESSION_DURATION_MS / 1000));
      res.json({
        user: {
          id: employee.id,
          employeeId: employee.employeeId,
          email: employee.email,
          firstName: employee.firstName,
          lastName: employee.lastName,
          roles,
          permissions: [...new Set(grants.map((grant) => grant.permissionCode).filter(Boolean))],
        },
      });
    } catch (error) {
      console.error("Échec de connexion employé :", error);
      res.status(503).json({ message: "Impossible de vous connecter pour le moment." });
    }
  });

  app.post("/api/staff/auth/logout", async (req, res) => {
    try {
      const token = readEmployeeToken(req);
      if (token) {
        const tokenHash = hashToken(token);
        const [sessions] = await pool.execute(
          "SELECT user_id AS userId FROM sessions WHERE token_hash = ?",
          [tokenHash],
        );
        await pool.execute(
          "UPDATE sessions SET revoked_at = CURRENT_TIMESTAMP WHERE token_hash = ? AND revoked_at IS NULL",
          [tokenHash],
        );
        if (sessions.length) {
          await writeAuditLog(pool, {
            actorUserId: sessions[0].userId,
            actorType: "employee",
            action: "staff.logout",
            entityType: "authentication",
          });
        }
      }
      clearEmployeeCookie(res);
      res.json({ message: "Session employé fermée." });
    } catch (error) {
      console.error("Échec de déconnexion employé :", error);
      res.status(503).json({ message: "Impossible de fermer la session employé." });
    }
  });

  app.get("/api/staff/auth/me", requireStaff, (req, res) => {
    const { userId, employeeId, email, firstName, lastName, roles, permissions } = req.staff;
    res.json({ user: { id: userId, employeeId, email, firstName, lastName, roles, permissions } });
  });

  app.get("/api/admin/roles", authenticateAdmin, requirePermission("employees.read"), async (req, res) => {
    try {
      const [[rows], [permissionRows]] = await Promise.all([
        pool.execute(
        `SELECT r.code AS roleCode, r.name AS roleName, r.description,
                p.code AS permissionCode, p.description AS permissionDescription
         FROM roles r
         LEFT JOIN role_permissions rp ON rp.role_id = r.id
         LEFT JOIN permissions p ON p.id = rp.permission_id
         ORDER BY r.id, p.code`,
        ),
        pool.execute("SELECT code, description FROM permissions ORDER BY code"),
      ]);
      const roles = new Map();
      rows.forEach((row) => {
        if (!roles.has(row.roleCode)) {
          roles.set(row.roleCode, {
            code: row.roleCode,
            name: row.roleName,
            description: row.description,
            permissions: [],
          });
        }
        if (row.permissionCode) {
          roles.get(row.roleCode).permissions.push({
            code: row.permissionCode,
            description: row.permissionDescription,
          });
        }
      });
      res.json({
        roles: [...roles.values()],
        permissions: permissionRows,
      });
    } catch (error) {
      console.error("Échec de lecture des rôles :", error);
      res.status(503).json({ message: "Impossible de charger les rôles." });
    }
  });

  app.put("/api/admin/roles/:code/permissions", authenticateAdmin, requirePermission("roles.manage"), async (req, res) => {
    const roleCode = req.params.code;
    const codes = req.body?.permissions;
    if (!req.staff?.roles?.includes("ADMIN") && !req.staff?.legacyAdmin) {
      return res.status(403).json({ message: "Seul un administrateur peut modifier les permissions des rôles." });
    }
    if (roleCode === "ADMIN") {
      return res.status(400).json({ message: "Les permissions du rôle ADMIN ne peuvent pas être réduites." });
    }
    if (!Array.isArray(codes) || codes.some((code) => typeof code !== "string") || new Set(codes).size !== codes.length) {
      return res.status(400).json({ message: "Liste de permissions invalide." });
    }
    if (codes.includes("roles.manage")) {
      return res.status(400).json({ message: "La gestion des permissions reste réservée aux administrateurs." });
    }
    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [roles] = await connection.execute("SELECT id FROM roles WHERE code = ? FOR UPDATE", [roleCode]);
      if (!roles.length) {
        await connection.rollback();
        return res.status(404).json({ message: "Rôle introuvable." });
      }
      const permissionIds = [];
      if (codes.length) {
        const [permissions] = await connection.execute(
          "SELECT id, code FROM permissions WHERE code IN (?)",
          [codes],
        );
        if (permissions.length !== codes.length) {
          await connection.rollback();
          return res.status(400).json({ message: "Une ou plusieurs permissions sont inconnues." });
        }
        permissionIds.push(...permissions.map((permission) => permission.id));
      }
      await connection.execute("DELETE FROM role_permissions WHERE role_id = ?", [roles[0].id]);
      for (const permissionId of permissionIds) {
        await connection.execute(
          "INSERT INTO role_permissions (role_id, permission_id) VALUES (?, ?)",
          [roles[0].id, permissionId],
        );
      }
      const actor = actorDetails(req);
      await writeAuditLog(connection, {
        ...actor,
        action: "role.permissions.updated",
        entityType: "role",
        entityId: roleCode,
        details: { permissionCodes: codes },
      });
      await connection.commit();
      res.json({ role: roleCode, permissions: codes });
    } catch (error) {
      if (connection) await connection.rollback();
      handleMutationError(res, error, "Échec de mise à jour des permissions de rôle :");
    } finally {
      connection?.release();
    }
  });

  app.get("/api/admin/employees", authenticateAdmin, requirePermission("employees.read"), async (req, res) => {
    try {
      const [rows] = await pool.execute(
        `SELECT e.id, e.employee_code AS employeeCode, e.first_name AS firstName,
                e.last_name AS lastName, e.phone, e.status, e.created_at AS createdAt,
                u.id AS userId, u.email, u.is_active AS isActive, r.code AS role
         FROM employees e
         JOIN users u ON u.id = e.user_id
         LEFT JOIN employee_roles er ON er.employee_id = e.id
         LEFT JOIN roles r ON r.id = er.role_id
         ORDER BY e.created_at DESC, e.id, r.code`,
      );
      const employees = new Map();
      rows.forEach((row) => {
        if (!employees.has(row.id)) {
          employees.set(row.id, {
            id: row.id,
            userId: row.userId,
            employeeCode: row.employeeCode,
            firstName: row.firstName,
            lastName: row.lastName,
            phone: row.phone,
            email: row.email,
            isActive: Boolean(row.isActive) && row.status === "active",
            createdAt: row.createdAt,
            roles: [],
          });
        }
        if (row.role) employees.get(row.id).roles.push(row.role);
      });
      res.json([...employees.values()]);
    } catch (error) {
      console.error("Échec de lecture des employés :", error);
      res.status(503).json({ message: "Impossible de charger les employés." });
    }
  });

  app.post("/api/admin/employees", authenticateAdmin, requirePermission("employees.manage"), async (req, res) => {
    let connection;
    try {
      const firstName = normalizeName(req.body?.firstName, "Le prénom");
      const lastName = normalizeName(req.body?.lastName, "Le nom");
      const email = normalizeEmail(req.body?.email);
      const password = req.body?.password;
      const phone = req.body?.phone === undefined ? "" : req.body.phone;
      const employeeCode = req.body?.employeeCode === undefined ? "" : req.body.employeeCode;
      const roleCodes = validateRoleCodes(req.body?.roles);
      if (typeof phone !== "string" || typeof employeeCode !== "string") {
        throw new Error("Téléphone ou code employé invalide.");
      }
      const cleanPhone = phone.trim();
      const cleanEmployeeCode = employeeCode.trim();
      if (!isValidEmail(email) || email.length > 254) throw new Error("Adresse e-mail invalide.");
      if (cleanPhone.length > 30) throw new Error("Le téléphone ne peut dépasser 30 caractères.");
      if (cleanPhone && !normalizePhone(cleanPhone)) throw new Error("Numéro de téléphone invalide.");
      if (cleanEmployeeCode && !/^[A-Za-z0-9_-]{2,32}$/.test(cleanEmployeeCode)) {
        throw new Error("Le code employé doit contenir de 2 à 32 caractères alphanumériques.");
      }
      const credentials = await hashPassword(password);
      connection = await pool.getConnection();
      await connection.beginTransaction();
      await ensureAssignableRoles(connection, req, roleCodes);
      const roles = await resolveRoleIds(connection, roleCodes);
      const [userResult] = await connection.execute(
        `INSERT INTO users (email, password_hash, password_salt, auth_provider)
         VALUES (?, ?, ?, 'password')`,
        [email, credentials.hash, credentials.salt],
      );
      const [employeeResult] = await connection.execute(
        `INSERT INTO employees (user_id, employee_code, first_name, last_name, phone)
         VALUES (?, ?, ?, ?, ?)`,
        [userResult.insertId, cleanEmployeeCode || null, firstName, lastName, cleanPhone || null],
      );
      for (const role of roles) {
        await connection.execute(
          "INSERT INTO employee_roles (employee_id, role_id) VALUES (?, ?)",
          [employeeResult.insertId, role.id],
        );
      }
      await writeAuditLog(connection, {
        ...actorDetails(req),
        action: "employee.created",
        entityType: "employee",
        entityId: employeeResult.insertId,
        details: { email, roles: roleCodes },
      });
      await connection.commit();
      res.status(201).json({
        id: employeeResult.insertId,
        email,
        firstName,
        lastName,
        phone: cleanPhone || null,
        roles: roleCodes,
        isActive: true,
      });
    } catch (error) {
      if (connection) await connection.rollback();
      handleMutationError(res, error, "Échec de création d'un employé :");
    } finally {
      connection?.release();
    }
  });

  app.patch("/api/admin/employees/:id", authenticateAdmin, requirePermission("employees.manage"), async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ message: "Identifiant employé invalide." });
    let connection;
    try {
      const id = req.params.id;
      const firstName = req.body?.firstName === undefined ? undefined : normalizeName(req.body.firstName, "Le prénom");
      const lastName = req.body?.lastName === undefined ? undefined : normalizeName(req.body.lastName, "Le nom");
      const email = req.body?.email === undefined ? undefined : normalizeEmail(req.body.email);
      let phone;
      if (req.body?.phone !== undefined) {
        if (typeof req.body.phone !== "string") throw new Error("Numéro de téléphone invalide.");
        phone = req.body.phone.trim();
      }
      let employeeCode;
      if (req.body?.employeeCode !== undefined) {
        if (typeof req.body.employeeCode !== "string") throw new Error("Code employé invalide.");
        employeeCode = req.body.employeeCode.trim();
      }
      const isActive = req.body?.isActive;
      const roleCodes = req.body?.roles === undefined ? undefined : validateRoleCodes(req.body.roles);
      if (email !== undefined && (!isValidEmail(email) || email.length > 254)) {
        throw new Error("Adresse e-mail invalide.");
      }
      if (phone && !normalizePhone(phone)) throw new Error("Numéro de téléphone invalide.");
      if (phone && phone.length > 30) throw new Error("Le téléphone ne peut dépasser 30 caractères.");
      if (employeeCode && !/^[A-Za-z0-9_-]{2,32}$/.test(employeeCode)) {
        throw new Error("Le code employé doit contenir de 2 à 32 caractères alphanumériques.");
      }
      if (isActive !== undefined && typeof isActive !== "boolean") throw new Error("État actif invalide.");
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [targets] = await connection.execute(
        `SELECT e.id, e.user_id AS userId, e.status, u.is_active AS isActive
         FROM employees e JOIN users u ON u.id = e.user_id
         WHERE e.id = ? FOR UPDATE`,
        [id],
      );
      if (!targets.length) {
        await connection.rollback();
        return res.status(404).json({ message: "Employé introuvable." });
      }
      const isAdministrator = req.staff?.roles?.includes("ADMIN") || req.staff?.legacyAdmin;
      if (!isAdministrator && targets[0].userId === req.staff?.userId) {
        await connection.rollback();
        return res.status(403).json({ message: "Vous ne pouvez pas modifier votre propre compte par cette interface." });
      }
      const [currentRoles] = await connection.execute(
        `SELECT r.code FROM employee_roles er JOIN roles r ON r.id = er.role_id
         WHERE er.employee_id = ?`,
        [id],
      );
      const previousRoleCodes = currentRoles.map((role) => role.code);
      if (previousRoleCodes.includes("ADMIN") && !isAdministrator) {
        await connection.rollback();
        return res.status(403).json({ message: "Seul un administrateur peut modifier le compte ADMIN." });
      }
      await ensureTargetRolesManageable(connection, req, id);
      const nextRoleCodes = roleCodes || previousRoleCodes;
      const disabling = isActive === false;
      const wasActive = targets[0].status === "active" && Boolean(targets[0].isActive);
      if (previousRoleCodes.includes("ADMIN") && wasActive && (disabling || !nextRoleCodes.includes("ADMIN"))) {
        await connection.execute("SELECT id FROM roles WHERE code = 'ADMIN' FOR UPDATE");
        const [counts] = await connection.execute(
          `SELECT COUNT(DISTINCT e.id) AS count
           FROM employees e JOIN users u ON u.id = e.user_id
           JOIN employee_roles er ON er.employee_id = e.id
           JOIN roles r ON r.id = er.role_id
           WHERE r.code = 'ADMIN' AND e.status = 'active' AND u.is_active = TRUE`,
        );
        if (Number(counts[0].count) <= 1) {
          await connection.rollback();
          return res.status(409).json({ message: "Le dernier administrateur actif ne peut pas être désactivé ou rétrogradé." });
        }
      }
      if (roleCodes) await ensureAssignableRoles(connection, req, roleCodes);
      const roles = roleCodes ? await resolveRoleIds(connection, roleCodes) : null;
      await connection.execute(
        `UPDATE employees SET
           first_name = COALESCE(?, first_name),
           last_name = COALESCE(?, last_name),
           status = COALESCE(?, status)
         WHERE id = ?`,
        [
          firstName ?? null,
          lastName ?? null,
          isActive === undefined ? null : isActive ? "active" : "disabled",
          id,
        ],
      );
      if (phone !== undefined) {
        await connection.execute("UPDATE employees SET phone = ? WHERE id = ?", [phone || null, id]);
      }
      if (employeeCode !== undefined) {
        await connection.execute("UPDATE employees SET employee_code = ? WHERE id = ?", [employeeCode || null, id]);
      }
      if (email !== undefined) {
        await connection.execute("UPDATE users SET email = ? WHERE id = ?", [email, targets[0].userId]);
      }
      if (isActive !== undefined) {
        await connection.execute("UPDATE users SET is_active = ? WHERE id = ?", [isActive, targets[0].userId]);
      }
      if (isActive === false) {
        await connection.execute(
          "UPDATE sessions SET revoked_at = CURRENT_TIMESTAMP WHERE user_id = ? AND revoked_at IS NULL",
          [targets[0].userId],
        );
      }
      if (roles) {
        await connection.execute(
          "UPDATE sessions SET revoked_at = CURRENT_TIMESTAMP WHERE user_id = ? AND revoked_at IS NULL",
          [targets[0].userId],
        );
        await connection.execute("DELETE FROM employee_roles WHERE employee_id = ?", [id]);
        for (const role of roles) {
          await connection.execute(
            "INSERT INTO employee_roles (employee_id, role_id) VALUES (?, ?)",
            [id, role.id],
          );
        }
      }
      await writeAuditLog(connection, {
        ...actorDetails(req),
        action: "employee.updated",
        entityType: "employee",
        entityId: id,
        details: {
          emailChanged: email !== undefined,
          isActive: isActive === undefined ? Boolean(targets[0].isActive) : isActive,
          roles: nextRoleCodes,
        },
      });
      await connection.commit();
      if (targets[0].userId === req.staff?.userId && (roles || isActive === false)) {
        clearEmployeeCookie(res);
      }
      res.json({ id, message: "Compte employé mis à jour." });
    } catch (error) {
      if (connection) await connection.rollback();
      handleMutationError(res, error, "Échec de modification d'un employé :");
    } finally {
      connection?.release();
    }
  });

  app.post("/api/admin/employees/:id/password-reset", authenticateAdmin, requirePermission("employees.manage"), async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ message: "Identifiant employé invalide." });
    let connection;
    try {
      const credentials = await hashPassword(req.body?.password);
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [targets] = await connection.execute(
        `SELECT e.user_id AS userId,
                EXISTS (
                  SELECT 1 FROM employee_roles er
                  JOIN roles r ON r.id = er.role_id
                  WHERE er.employee_id = e.id AND r.code = 'ADMIN'
                ) AS hasAdminRole
         FROM employees e WHERE e.id = ? FOR UPDATE`,
        [req.params.id],
      );
      if (!targets.length) {
        await connection.rollback();
        return res.status(404).json({ message: "Employé introuvable." });
      }
      const isAdministrator = req.staff?.roles?.includes("ADMIN") || req.staff?.legacyAdmin;
      if (!isAdministrator &&
          (targets[0].userId === req.staff?.userId || Boolean(targets[0].hasAdminRole))) {
        await connection.rollback();
        return res.status(403).json({ message: "Seul un administrateur peut réinitialiser ce compte." });
      }
      await ensureTargetRolesManageable(connection, req, req.params.id);
      await connection.execute(
        "UPDATE users SET password_hash = ?, password_salt = ?, auth_provider = 'password' WHERE id = ?",
        [credentials.hash, credentials.salt, targets[0].userId],
      );
      await connection.execute(
        "UPDATE sessions SET revoked_at = CURRENT_TIMESTAMP WHERE user_id = ? AND revoked_at IS NULL",
        [targets[0].userId],
      );
      await writeAuditLog(connection, {
        ...actorDetails(req),
        action: "employee.password_reset",
        entityType: "employee",
        entityId: req.params.id,
      });
      await connection.commit();
      if (targets[0].userId === req.staff?.userId) clearEmployeeCookie(res);
      res.json({ message: "Mot de passe réinitialisé; les sessions actives ont été révoquées." });
    } catch (error) {
      if (connection) await connection.rollback();
      handleMutationError(res, error, "Échec de réinitialisation du mot de passe employé :");
    } finally {
      connection?.release();
    }
  });
}

module.exports = { registerStaffRoutes };
