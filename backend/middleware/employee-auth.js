const { hashToken } = require("../accounts");
const { hasPermission } = require("../config/roles");
const EMPLOYEE_COOKIE = "ema_employee_session";

function readEmployeeToken(req) {
  const cookies = req.get("cookie") || "";
  for (const part of cookies.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== EMPLOYEE_COOKIE) continue;
    const token = part.slice(separator + 1).trim();
    return /^[a-f0-9]{64}$/i.test(token) ? token : null;
  }
  return null;
}

function setEmployeeCookie(res, token, maxAgeSeconds) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.append(
    "Set-Cookie",
    `${EMPLOYEE_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secure}`,
  );
}

function clearEmployeeCookie(res) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.append(
    "Set-Cookie",
    `${EMPLOYEE_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`,
  );
}

function requireEmployeeSession(pool) {
  return async (req, res, next) => {
    const token = readEmployeeToken(req);
    if (!token) return res.status(401).json({ message: "Session employé requise." });

    try {
      const tokenHash = hashToken(token);
      const [sessions] = await pool.execute(
        `SELECT u.id AS userId, e.id AS employeeId, u.email,
                e.first_name AS firstName, e.last_name AS lastName,
                s.token_hash AS tokenHash
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         JOIN employees e ON e.user_id = u.id
         WHERE s.token_hash = ? AND s.revoked_at IS NULL
           AND s.expires_at > CURRENT_TIMESTAMP
           AND u.is_active = TRUE AND e.status = 'active'`,
        [tokenHash],
      );
      if (!sessions.length) {
        clearEmployeeCookie(res);
        return res.status(401).json({ message: "Session employé invalide ou expirée." });
      }

      const [grants] = await pool.execute(
        `SELECT r.code AS roleCode, p.code AS permissionCode
         FROM employee_roles er
         JOIN roles r ON r.id = er.role_id
         LEFT JOIN role_permissions rp ON rp.role_id = r.id
         LEFT JOIN permissions p ON p.id = rp.permission_id
         WHERE er.employee_id = ?`,
        [sessions[0].employeeId],
      );
      const roles = [...new Set(grants.map((grant) => grant.roleCode))];
      const permissions = [...new Set(grants.map((grant) => grant.permissionCode).filter(Boolean))];
      if (!roles.length) {
        clearEmployeeCookie(res);
        return res.status(403).json({ message: "Aucun rôle n'est attribué à ce compte." });
      }

      req.staff = { ...sessions[0], roles, permissions };
      next();
    } catch (error) {
      console.error("Échec de vérification de la session employé :", error);
      res.status(503).json({ message: "Impossible de vérifier la session employé." });
    }
  };
}

function requirePermission(permission) {
  return (req, res, next) => {
    if (req.staff?.legacyAdmin === true) return next();
    if (!req.staff) return res.status(401).json({ message: "Authentification requise." });
    if (hasPermission(req.staff.roles, req.staff.permissions, permission)) {
      return next();
    }
    return res.status(403).json({ message: "Permission insuffisante." });
  };
}

module.exports = {
  clearEmployeeCookie,
  readEmployeeToken,
  requireEmployeeSession,
  requirePermission,
  setEmployeeCookie,
};
