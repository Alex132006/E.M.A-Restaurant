const crypto = require("node:crypto");
const express = require("express");
const fs = require("node:fs");
const path = require("node:path");
const {
  hashPassword,
  hashToken,
  normalizeEmail,
  publicUser,
  validatePassword,
  validateProfile,
  validateRegistration,
  verifyPassword,
} = require("./accounts");
const {
  escapeHtml,
  isValidEmail,
  normalizePhone,
  sendTransactionalEmail,
} = require("./notifications");
const { getProductPrice, normalizeProductName } = require("./catalog");
const { getAdminEmail, getAdminWhatsAppNumber } = require("./config/settings");
const { requireEmployeeSession, requirePermission } = require("./middleware/employee-auth");
const { writeAuditLog } = require("./services/audit-log");
const { ORDER_STATUS_TRANSITIONS } = require("./services/order-workflow");
const {
  clearLoginAttempts,
  getLoginIdentifier,
  recordFailedLoginAttempt,
  startLoginAttempt,
} = require("./services/staff-auth");
const { registerStaffRoutes } = require("./routes/staff");
const { registerKitchenRoutes } = require("./routes/kitchen");

const ORDER_PAYMENTS = new Set(["mtn", "airtel", "especes"]);
const ORDER_RECEPTIONS = new Set(["livraison", "retrait"]);
const MAX_ORDER_ITEMS = 30;
const CUSTOMER_COOKIE = "ema_customer_session";
const SESSION_DURATION_MS = 24 * 60 * 60 * 1000;
const REMEMBERED_SESSION_DURATION_MS = 30 * SESSION_DURATION_MS;

function cleanText(value, maxLength, field, required = false) {
  if (typeof value !== "string") {
    if (required) throw new Error(`${field} est obligatoire.`);
    return "";
  }
  const text = value.trim();
  if (required && !text) throw new Error(`${field} est obligatoire.`);
  if (text.length > maxLength) throw new Error(`${field} est trop long.`);
  return text;
}

function validateCustomer(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Informations client invalides.");
  }
  const client = {
    nom: cleanText(data.nom, 120, "Le nom", true),
    telephone: cleanText(data.telephone, 30, "Le téléphone", true),
    email: cleanText(data.email, 254, "L'adresse e-mail"),
  };
  if (!normalizePhone(client.telephone)) throw new Error("Numéro de téléphone client invalide.");
  if (client.email && !isValidEmail(client.email)) throw new Error("Adresse e-mail client invalide.");
  return client;
}

function validateOrder(data, priceLookup = getProductPrice) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Commande invalide.");
  }
  const client = validateCustomer(data.client);
  if (!ORDER_RECEPTIONS.has(data.client.reception)) throw new Error("Mode de réception invalide.");
  if (!ORDER_PAYMENTS.has(data.client.paiement)) throw new Error("Mode de paiement invalide.");
  client.reception = data.client.reception;
  client.paiement = data.client.paiement;
  client.quartier = cleanText(data.client.quartier, 120, "Le quartier", client.reception === "livraison");
  client.adresse = cleanText(data.client.adresse, 250, "L'adresse", client.reception === "livraison");
  client.indication = cleanText(data.client.indication, 250, "Le point de repère");
  client.commune = cleanText(data.client.commune, 100, "La commune");
  client.commentaire = cleanText(data.client.commentaire, 1000, "Les instructions");

  if (!Array.isArray(data.produits) || data.produits.length < 1 || data.produits.length > MAX_ORDER_ITEMS) {
    throw new Error("La commande doit contenir entre 1 et 30 plats.");
  }
  const produits = data.produits.map((item) => {
    if (!item || typeof item !== "object") throw new Error("Plat invalide.");
    const name = cleanText(item.name, 120, "Le nom du plat", true);
    const price = Number(item.price);
    const quantity = Number(item.quantity);
    if (!Number.isSafeInteger(price) || price < 1 || price > 100000000) {
      throw new Error(`Prix invalide pour le plat ${name}.`);
    }
    const catalogPrice = priceLookup(name);
    if (catalogPrice === undefined) throw new Error(`Le plat ${name} n'est pas disponible.`);
    if (price !== catalogPrice) throw new Error(`Le prix du plat ${name} a changé. Actualisez le menu.`);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) {
      throw new Error(`Quantité invalide pour le plat ${name}.`);
    }

    return { name, price, quantity };
  });
  const sousTotal = produits.reduce((total, item) => total + item.price * item.quantity, 0);
  if (!Number.isSafeInteger(sousTotal)) throw new Error("Montant total invalide.");
  const date = new Date().toISOString();
  return {
    reference: `EMA-${Date.now()}-${crypto.randomBytes(8).toString("hex").toUpperCase()}`,
    date,
    client,
    produits,
    quantiteTotale: produits.reduce((total, item) => total + item.quantity, 0),
    sousTotal,
    fraisLivraison: null,
    totalProvisoire: sousTotal,
    statut: "En attente de confirmation",
  };
}

function readCustomerToken(req) {
  const cookies = req.get("cookie") || "";
  for (const part of cookies.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0 || part.slice(0, separator).trim() !== CUSTOMER_COOKIE) continue;
    const token = part.slice(separator + 1).trim();
    return /^[a-f0-9]{64}$/i.test(token) ? token : null;
  }
  return null;
}

function setCustomerCookie(res, token, maxAgeSeconds) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.append(
    "Set-Cookie",
    `${CUSTOMER_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secure}`,
  );
}

function clearCustomerCookie(res) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.append(
    "Set-Cookie",
    `${CUSTOMER_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`,
  );
}

async function findCustomerSession(pool, req) {
  const token = readCustomerToken(req);
  if (!token) return null;
  const tokenHash = hashToken(token);
  const [rows] = await pool.execute(
    `SELECT c.id, c.first_name, c.last_name, c.phone, c.email, c.created_at,
            s.token_hash
     FROM customer_sessions s
     JOIN customers c ON c.id = s.customer_id
     WHERE s.token_hash = ? AND s.expires_at > CURRENT_TIMESTAMP`,
    [tokenHash],
  );
  return rows[0] ? { ...rows[0], tokenHash } : null;
}

function customerAuthentication(pool) {
  return async (req, res, next) => {
    try {
      const customer = await findCustomerSession(pool, req);
      if (!customer) return res.status(401).json({ message: "Connexion client requise." });
      req.customer = customer;
      next();
    } catch (error) {
      console.error("Échec de vérification de la session client :", error);
      res.status(503).json({ message: "Impossible de vérifier la session client." });
    }
  };
}

async function issueCustomerSession(pool, res, customerId, remember = false) {
  const token = crypto.randomBytes(32).toString("hex");
  const duration = remember ? REMEMBERED_SESSION_DURATION_MS : SESSION_DURATION_MS;
  const expiresAt = new Date(Date.now() + duration);
  await pool.execute(
    "INSERT INTO customer_sessions (token_hash, customer_id, expires_at) VALUES (?, ?, ?)",
    [hashToken(token), customerId, expiresAt],
  );
  setCustomerCookie(res, token, Math.floor(duration / 1000));
}

function validateProduct(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Informations produit invalides.");
  }
  const name = cleanText(data.name, 120, "Le nom du produit", true);
  const category = cleanText(data.category, 80, "La catégorie", true);
  const imagePath = cleanText(data.imagePath || "/img/acceuil.png", 255, "L'image", true);
  const price = Number(data.price);
  if (!Number.isSafeInteger(price) || price < 1 || price > 100000000) {
    throw new Error("Le prix du produit doit être un montant FCFA valide.");
  }
  if (!/^\/img\/[\p{L}\p{N} ._()+’'-]+\.(?:png|jpe?g|webp)$/iu.test(imagePath)) {
    throw new Error("L'image doit être un fichier existant du dossier /img.");
  }
  return { name, category, price, imagePath };
}

function decodePayload(payload) {
  return typeof payload === "string" ? JSON.parse(payload) : payload;
}

function validateReservation(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Réservation invalide.");
  }
  const client = validateCustomer(data.client);
  const date = cleanText(data.date, 10, "La date", true);
  const heure = cleanText(data.heure, 5, "L'heure", true);
  const parsedDate = new Date(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== date) {
    throw new Error("Date de réservation invalide.");
  }
  const todayParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Brazzaville",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const today = `${todayParts.find((part) => part.type === "year").value}-${todayParts.find((part) => part.type === "month").value}-${todayParts.find((part) => part.type === "day").value}`;
  if (date < today) throw new Error("La date de réservation ne peut pas être passée.");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(heure)) throw new Error("Heure de réservation invalide.");
  const personnes = Number(data.personnes);
  if (!(Number.isInteger(personnes) && personnes >= 1 && personnes <= 10) && data.personnes !== "Plus de 10") {
    throw new Error("Nombre de personnes invalide.");
  }
  return {
    reference: `RES-${Date.now()}-${crypto.randomBytes(8).toString("hex").toUpperCase()}`,
    date,
    heure,
    personnes: String(data.personnes),
    client,
    occasion: cleanText(data.occasion, 120, "L'occasion"),
    message: cleanText(data.message, 1000, "Les demandes"),
    statut: "En attente de confirmation",
  };
}

function validIdempotencyKey(value) {
  return typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value)
    ? value
    : crypto.randomUUID();
}

async function insertNotificationRows(connection, entityType, entityId, eventType, entity, adminEmail, adminPhone) {
  const recipients = [
    { channel: "whatsapp", recipient_type: "admin", recipient: adminPhone },
    { channel: "email", recipient_type: "admin", recipient: adminEmail },
  ];
  if (entityType === "order" && eventType === "order_created" && entity.client.email) {
    recipients.push({
      channel: "email",
      recipient_type: "customer",
      recipient: entity.client.email,
    });
  }
  for (const item of recipients) {
    await connection.execute(
      `INSERT IGNORE INTO notification_logs
       (entity_type, entity_id, event_type, channel, recipient_type, recipient)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [entityType, entityId, eventType, item.channel, item.recipient_type, item.recipient],
    );
  }
}

function adminAuthentication(token, employeeAuthentication) {
  return (req, res, next) => {
    const supplied = req.get("authorization")?.replace(/^Bearer\s+/i, "");
    if (supplied) {
      if (typeof token !== "string" || Buffer.byteLength(token) < 32 || /^replace-with-/i.test(token)) {
        return res.status(503).json({ message: "Authentification administrateur historique non configurée." });
      }
      const expectedBuffer = Buffer.from(token);
      const suppliedBuffer = Buffer.from(supplied);
      if (expectedBuffer.length !== suppliedBuffer.length || !crypto.timingSafeEqual(expectedBuffer, suppliedBuffer)) {
        return res.status(401).json({ message: "Jeton administrateur invalide." });
      }
      req.staff = { legacyAdmin: true, roles: ["ADMIN"], permissions: ["*"], userId: null };
      return next();
    }
    return employeeAuthentication(req, res, next);
  };
}

function createApp({ pool, adminToken, publicDirectory }) {
  const app = express();
  const publicPath = publicDirectory || path.join(__dirname, "..");
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (process.env.NODE_ENV === "production") {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    next();
  });
  app.use(express.json({ limit: "100kb" }));

  const requireCustomer = customerAuthentication(pool);
  // Les routes cuisine réutilisent les sessions employé et les permissions RBAC.
  registerKitchenRoutes(app, { pool });

  app.post("/api/auth/register", async (req, res) => {
    try {
      const customer = validateRegistration(req.body);
      const credentials = await hashPassword(customer.password);
      const [result] = await pool.execute(
        `INSERT INTO customers
           (first_name, last_name, phone, email, password_hash, password_salt)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          customer.prenom,
          customer.nom,
          customer.telephone,
          customer.email,
          credentials.hash,
          credentials.salt,
        ],
      );
      await issueCustomerSession(pool, res, result.insertId);
      const [rows] = await pool.execute(
        "SELECT id, first_name, last_name, phone, email, created_at FROM customers WHERE id = ?",
        [result.insertId],
      );
      res.status(201).json({ user: publicUser(rows[0]) });
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({ message: "Un compte existe déjà avec cette adresse e-mail." });
      }
      if (error.message && !error.code) return res.status(400).json({ message: error.message });
      console.error("Échec de création du compte client :", error);
      res.status(503).json({ message: "Impossible de créer le compte pour le moment." });
    }
  });

  app.post("/api/auth/login", async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const password = req.body?.password;
    if (!isValidEmail(email) || email.length > 254 || typeof password !== "string" || password.length > 128) {
      return res.status(400).json({ message: "Adresse e-mail ou mot de passe invalide." });
    }
    try {
      const identifierHash = getLoginIdentifier(`${email}:customer`, req.ip || "");
      const attempt = await startLoginAttempt(pool, identifierHash);
      if (attempt.blocked) {
        return res.status(429).json({ message: "Trop de tentatives. Réessayez dans 15 minutes." });
      }
      const [rows] = await pool.execute(
        `SELECT id, first_name, last_name, phone, email, created_at, password_hash, password_salt
         FROM customers WHERE email = ?`,
        [email],
      );
      const customer = rows[0];
      if (!customer || !(await verifyPassword(password, customer.password_salt, customer.password_hash))) {
        await recordFailedLoginAttempt(pool, identifierHash);
        return res.status(401).json({ message: "Adresse e-mail ou mot de passe incorrect." });
      }
      await issueCustomerSession(pool, res, customer.id, req.body.remember === true);
      await clearLoginAttempts(pool, identifierHash);
      res.json({ user: publicUser(customer) });
    } catch (error) {
      console.error("Échec de connexion client :", error);
      res.status(503).json({ message: "Impossible de vous connecter pour le moment." });
    }
  });

  app.post("/api/auth/logout", async (req, res) => {
    try {
      const token = readCustomerToken(req);
      if (token) {
        await pool.execute("DELETE FROM customer_sessions WHERE token_hash = ?", [hashToken(token)]);
      }
      clearCustomerCookie(res);
      res.json({ message: "Vous êtes déconnecté." });
    } catch (error) {
      console.error("Échec de déconnexion client :", error);
      res.status(503).json({ message: "Impossible de fermer la session." });
    }
  });

  app.get("/api/auth/me", requireCustomer, (req, res) => {
    res.json({ user: publicUser(req.customer) });
  });

  app.post("/api/auth/forgot-password", async (req, res) => {
    const genericMessage = "Si cette adresse correspond à un compte, des instructions de réinitialisation seront envoyées.";
    const email = normalizeEmail(req.body?.email);
    if (!isValidEmail(email)) return res.status(400).json({ message: "Adresse e-mail invalide." });
    try {
      const [rows] = await pool.execute(
        "SELECT id, email FROM customers WHERE email = ?",
        [email],
      );
      if (rows.length) {
        const token = crypto.randomBytes(32).toString("hex");
        const tokenHash = hashToken(token);
        await pool.execute(
          `INSERT INTO password_reset_tokens (token_hash, customer_id, expires_at)
           VALUES (?, ?, DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 1 HOUR))`,
          [tokenHash, rows[0].id],
        );
        try {
          const baseUrl = new URL(process.env.APP_BASE_URL || "http://localhost:3000");
          if (!["http:", "https:"].includes(baseUrl.protocol) ||
              (process.env.NODE_ENV === "production" && baseUrl.protocol !== "https:")) {
            throw new Error("APP_BASE_URL doit utiliser HTTPS en production.");
          }
          const resetUrl = new URL("/front-end/html/connect/nouveau-mot-de-passe.html", baseUrl);
          resetUrl.searchParams.set("token", token);
          await sendTransactionalEmail({
            to: rows[0].email,
            subject: "Réinitialisation du mot de passe – E.M.A RESTAURANT",
            text: `Pour choisir un nouveau mot de passe, ouvrez ce lien (valide une heure) : ${resetUrl.href}`,
            html: `<p>Une demande de réinitialisation a été effectuée pour votre compte E.M.A.</p><p><a href="${resetUrl.href}">Choisir un nouveau mot de passe</a></p><p>Ce lien expire dans une heure. Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.</p>`,
          });
        } catch (error) {
          await pool.execute(
            "DELETE FROM password_reset_tokens WHERE token_hash = ?",
            [tokenHash],
          );
          console.error("Échec de l'envoi du lien de réinitialisation :", error);
        }
      }
      res.status(202).json({ message: genericMessage });
    } catch (error) {
      console.error("Échec de la demande de réinitialisation :", error);
      res.status(503).json({ message: "Impossible de traiter la demande pour le moment." });
    }
  });

  app.post("/api/auth/reset-password", async (req, res) => {
    const token = req.body?.token;
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/i.test(token)) {
      return res.status(400).json({ message: "Lien de réinitialisation invalide ou expiré." });
    }
    let credentials;
    try {
      validatePassword(req.body?.password);
      credentials = await hashPassword(req.body.password);
    } catch (error) {
      return res.status(400).json({ message: error.message });
    }
    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        `SELECT customer_id FROM password_reset_tokens
         WHERE token_hash = ? AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP
         FOR UPDATE`,
        [hashToken(token)],
      );
      if (!rows.length) {
        await connection.rollback();
        return res.status(400).json({ message: "Lien de réinitialisation invalide ou expiré." });
      }
      const customerId = rows[0].customer_id;
      await connection.execute(
        "UPDATE customers SET password_hash = ?, password_salt = ? WHERE id = ?",
        [credentials.hash, credentials.salt, customerId],
      );
      await connection.execute(
        "UPDATE password_reset_tokens SET used_at = CURRENT_TIMESTAMP WHERE token_hash = ?",
        [hashToken(token)],
      );
      await connection.execute(
        "DELETE FROM customer_sessions WHERE customer_id = ?",
        [customerId],
      );
      await connection.commit();
      clearCustomerCookie(res);
      res.json({ message: "Mot de passe modifié. Vous pouvez vous connecter." });
    } catch (error) {
      if (connection) await connection.rollback();
      console.error("Échec de réinitialisation du mot de passe :", error);
      res.status(503).json({ message: "Impossible de modifier le mot de passe." });
    } finally {
      connection?.release();
    }
  });

  app.patch("/api/account/profile", requireCustomer, async (req, res) => {
    try {
      const profile = validateProfile(req.body);
      await pool.execute(
        "UPDATE customers SET first_name = ?, last_name = ?, phone = ? WHERE id = ?",
        [profile.prenom, profile.nom, profile.telephone, req.customer.id],
      );
      const [rows] = await pool.execute(
        "SELECT id, first_name, last_name, phone, email, created_at FROM customers WHERE id = ?",
        [req.customer.id],
      );
      res.json({ user: publicUser(rows[0]) });
    } catch (error) {
      if (error.message && !error.code) return res.status(400).json({ message: error.message });
      console.error("Échec de mise à jour du profil client :", error);
      res.status(503).json({ message: "Impossible d'enregistrer le profil." });
    }
  });

  app.put("/api/account/password", requireCustomer, async (req, res) => {
    const currentPassword = req.body?.currentPassword;
    let credentials;
    try {
      validatePassword(req.body?.password);
      const [rows] = await pool.execute(
        "SELECT password_hash, password_salt FROM customers WHERE id = ?",
        [req.customer.id],
      );
      if (!rows.length || !(await verifyPassword(currentPassword, rows[0].password_salt, rows[0].password_hash))) {
        return res.status(400).json({ message: "Mot de passe actuel incorrect." });
      }
      credentials = await hashPassword(req.body.password);
    } catch (error) {
      if (error.message && !error.code) return res.status(400).json({ message: error.message });
      console.error("Échec de vérification du mot de passe client :", error);
      return res.status(503).json({ message: "Impossible de modifier le mot de passe." });
    }
    try {
      await pool.execute(
        "UPDATE customers SET password_hash = ?, password_salt = ? WHERE id = ?",
        [credentials.hash, credentials.salt, req.customer.id],
      );
      await pool.execute(
        "DELETE FROM customer_sessions WHERE customer_id = ? AND token_hash <> ?",
        [req.customer.id, req.customer.tokenHash],
      );
      res.json({ message: "Mot de passe modifié." });
    } catch (error) {
      console.error("Échec de mise à jour du mot de passe client :", error);
      res.status(503).json({ message: "Impossible de modifier le mot de passe." });
    }
  });

  app.get("/api/account/orders", requireCustomer, async (req, res) => {
    try {
      const [rows] = await pool.execute(
        `SELECT reference, status, payload, created_at
         FROM orders WHERE customer_id = ? ORDER BY created_at DESC LIMIT 100`,
        [req.customer.id],
      );
      res.json(rows.map((row) => {
        const order = decodePayload(row.payload);
        return {
          reference: row.reference,
          statut: row.status,
          date: row.created_at,
          total: order.totalProvisoire,
          reception: order.client.reception,
          produits: order.produits,
        };
      }));
    } catch (error) {
      console.error("Échec de lecture des commandes client :", error);
      res.status(503).json({ message: "Impossible de charger les commandes." });
    }
  });

  app.get("/api/account/reservations", requireCustomer, async (req, res) => {
    try {
      const [rows] = await pool.execute(
        `SELECT reference, status, payload, created_at
         FROM reservations WHERE customer_id = ? ORDER BY created_at DESC LIMIT 100`,
        [req.customer.id],
      );
      res.json(rows.map((row) => {
        const reservation = decodePayload(row.payload);
        return {
          reference: row.reference,
          statut: row.status,
          dateCreation: row.created_at,
          date: reservation.date,
          heure: reservation.heure,
          personnes: reservation.personnes,
        };
      }));
    } catch (error) {
      console.error("Échec de lecture des réservations client :", error);
      res.status(503).json({ message: "Impossible de charger les réservations." });
    }
  });

  app.get("/api/products", async (req, res) => {
    try {
      const [rows] = await pool.execute(
        `SELECT id, name, category, price, image_path AS imagePath
         FROM products WHERE is_active = TRUE ORDER BY category, name`,
      );
      res.json(rows);
    } catch (error) {
      console.error("Échec de lecture du menu :", error);
      res.status(503).json({ message: "Impossible de charger le menu." });
    }
  });

  app.post("/api/contact", async (req, res) => {
    try {
      const name = cleanText(req.body?.name, 120, "Le nom", true);
      const email = normalizeEmail(req.body?.email);
      const phone = cleanText(req.body?.phone, 30, "Le téléphone");
      const subject = cleanText(req.body?.subject, 160, "Le sujet", true);
      const message = cleanText(req.body?.message, 3000, "Le message", true);
      if (/[\r\n]/.test(subject)) {
        return res.status(400).json({ message: "Le sujet ne peut pas contenir de saut de ligne." });
      }
      if (!isValidEmail(email)) return res.status(400).json({ message: "Adresse e-mail invalide." });
      if (phone && !normalizePhone(phone)) return res.status(400).json({ message: "Numéro de téléphone invalide." });
      const [result] = await pool.execute(
        `INSERT INTO contact_messages (name, email, phone, subject, message)
         VALUES (?, ?, ?, ?, ?)`,
        [name, email, phone || null, subject, message],
      );
      try {
        await sendTransactionalEmail({
          to: getAdminEmail(),
          subject: `[CONTACT] E.M.A RESTAURANT – ${subject}`,
          text: `Message de ${name} (${email})${phone ? ` · ${phone}` : ""}\n\n${message}`,
          html: `<h1>Nouveau message de contact</h1><p><strong>${escapeHtml(name)}</strong> · ${escapeHtml(email)}${phone ? ` · ${escapeHtml(phone)}` : ""}</p><p><strong>${escapeHtml(subject)}</strong></p><p>${escapeHtml(message).replace(/\n/g, "<br>")}</p>`,
        });
      } catch (error) {
        console.error(`Le message de contact ${result.insertId} est conservé, mais l'e-mail n'a pas pu être envoyé :`, error);
      }
      res.status(201).json({ message: "Votre message a été enregistré. Notre équipe vous répondra dès que possible." });
    } catch (error) {
      if (error.message && !error.code) return res.status(400).json({ message: error.message });
      console.error("Échec d'enregistrement du message de contact :", error);
      res.status(503).json({ message: "Impossible d'enregistrer le message. Réessayez plus tard." });
    }
  });

  app.post("/api/orders", async (req, res) => {
    let order;
    try {
      const [products] = await pool.execute(
        "SELECT name, price FROM products WHERE is_active = TRUE",
      );
      const prices = new Map(
        products.map((product) => [normalizeProductName(product.name), Number(product.price)]),
      );
      order = validateOrder(req.body, (name) => prices.get(normalizeProductName(name)));
      const customer = await findCustomerSession(pool, req);
      const customerId = customer?.id || null;
      const key = validIdempotencyKey(req.get("Idempotency-Key"));
      const connection = await pool.getConnection();
      let orderId;
      try {
        await connection.beginTransaction();
        const [result] = await connection.execute(
          `INSERT INTO orders (reference, idempotency_key, status, payload, customer_id)
           VALUES (?, ?, ?, ?, ?)`,
          [order.reference, key, order.statut, JSON.stringify(order), customerId],
        );
        orderId = result.insertId;
        await insertNotificationRows(
          connection,
          "order",
          orderId,
          "order_created",
          order,
          getAdminEmail(),
          getAdminWhatsAppNumber(),
        );
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        if (error.code === "ER_DUP_ENTRY") {
          const [rows] = await pool.execute(
            "SELECT reference, payload FROM orders WHERE idempotency_key = ?",
            [key],
          );
          if (rows.length) {
            const existing = typeof rows[0].payload === "string" ? JSON.parse(rows[0].payload) : rows[0].payload;
            return res.status(200).json({ reference: rows[0].reference, statut: existing.statut, replay: true });
          }
        }
        throw error;
      } finally {
        connection.release();
      }
      res.status(201).json({ reference: order.reference, statut: order.statut });
    } catch (error) {
      if (error instanceof SyntaxError) return res.status(400).json({ message: "JSON invalide." });
      if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "Cette requête a déjà été enregistrée." });
      if (error.message && !error.code) return res.status(400).json({ message: error.message });
      console.error("Échec de l'enregistrement de la commande :", error);
      res.status(503).json({ message: "Impossible d'enregistrer la commande. Veuillez réessayer." });
    }
  });

  app.get("/api/orders/:reference", async (req, res) => {
    try {
      const [rows] = await pool.execute(
        "SELECT reference, status, payload FROM orders WHERE reference = ?",
        [req.params.reference],
      );
      if (!rows.length) return res.status(404).json({ message: "Commande introuvable." });
      const order = typeof rows[0].payload === "string" ? JSON.parse(rows[0].payload) : rows[0].payload;
      res.json({
        reference: rows[0].reference,
        statut: rows[0].status,
        total: order.totalProvisoire,
        reception: order.client.reception,
        quantiteTotale: order.quantiteTotale,
        produits: order.produits,
      });
    } catch (error) {
      console.error("Échec de lecture de la commande :", error);
      res.status(503).json({ message: "Impossible de consulter la commande." });
    }
  });

  app.post("/api/reservations", async (req, res) => {
    try {
      const reservation = validateReservation(req.body);
      const customer = await findCustomerSession(pool, req);
      const customerId = customer?.id || null;
      const key = validIdempotencyKey(req.get("Idempotency-Key"));
      const connection = await pool.getConnection();
      try {
        await connection.beginTransaction();
        const [result] = await connection.execute(
          `INSERT INTO reservations (reference, idempotency_key, status, payload, customer_id)
           VALUES (?, ?, ?, ?, ?)`,
          [reservation.reference, key, reservation.statut, JSON.stringify(reservation), customerId],
        );
        await insertNotificationRows(
          connection,
          "reservation",
          result.insertId,
          "reservation_created",
          reservation,
          getAdminEmail(),
          getAdminWhatsAppNumber(),
        );
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        if (error.code === "ER_DUP_ENTRY") {
          const [rows] = await pool.execute(
            "SELECT reference, status FROM reservations WHERE idempotency_key = ?",
            [key],
          );
          if (rows.length) return res.status(200).json({ reference: rows[0].reference, statut: rows[0].status, replay: true });
        }
        throw error;
      } finally {
        connection.release();
      }
      res.status(201).json({ reference: reservation.reference, statut: reservation.statut });
    } catch (error) {
      if (error instanceof SyntaxError) return res.status(400).json({ message: "JSON invalide." });
      if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "Cette requête a déjà été enregistrée." });
      if (error.message && !error.code) return res.status(400).json({ message: error.message });
      console.error("Échec de l'enregistrement de la réservation :", error);
      res.status(503).json({ message: "Impossible d'enregistrer la réservation. Veuillez réessayer." });
    }
  });

  const authenticateAdmin = adminAuthentication(adminToken, requireEmployeeSession(pool));
  app.use("/api/admin", (req, res, next) => {
    const method = req.method.toUpperCase();
    if (["GET", "HEAD", "OPTIONS"].includes(method)) return next();
    res.once("finish", () => {
      if (res.statusCode < 200 || res.statusCode >= 300) return;
      if (req.path.startsWith("/employees") || req.path.startsWith("/roles")) return;
      const staff = req.staff;
      const resource = req.path.split("/")[1] || "api";
      writeAuditLog(pool, {
        actorUserId: staff?.userId || null,
        actorType: staff?.legacyAdmin ? "legacy_admin" : staff ? "employee" : "system",
        action: `admin.${resource}.${method.toLowerCase()}`,
        entityType: resource,
        entityId: req.params.reference || req.params.id || null,
        details: { route: req.route?.path || req.path, status: res.statusCode },
        ipHash: hashToken(req.ip || ""),
      }).catch((error) => console.error("Échec de journalisation de l'action administrateur :", error));
    });
    next();
  });
  registerStaffRoutes(app, { pool, authenticateAdmin });

  app.get("/api/admin/orders", authenticateAdmin, requirePermission("orders.read"), async (req, res) => {
    const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 100));
    try {
      const [rows] = await pool.execute(
        `SELECT reference, status, payload, created_at
         FROM orders ORDER BY created_at DESC LIMIT ?`,
        [limit],
      );
      res.json(rows.map((row) => {
        const order = decodePayload(row.payload);
        return {
          reference: row.reference,
          statut: row.status,
          date: row.created_at,
          client: order.client,
          produits: order.produits,
          total: order.totalProvisoire,
          fraisLivraison: order.fraisLivraison,
        };
      }));
    } catch (error) {
      console.error("Échec de lecture des commandes administrateur :", error);
      res.status(503).json({ message: "Impossible de charger les commandes." });
    }
  });

  app.patch("/api/admin/orders/:reference/status", authenticateAdmin, requirePermission("orders.status.update"), async (req, res) => {
    const status = typeof req.body?.status === "string" ? req.body.status.trim() : "";
    if (!status || status.length > 40) return res.status(400).json({ message: "Statut de commande invalide." });
    if (status === "Annulée") {
      try {
        await changeStatus("order", req.params.reference, "cancel", res);
      } catch (error) {
        console.error("Échec de mise à jour de la commande :", error);
        res.status(503).json({ message: "Impossible de mettre à jour la commande." });
      }
      return;
    }

    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        "SELECT id, status, payload FROM orders WHERE reference = ? FOR UPDATE",
        [req.params.reference],
      );
      if (!rows.length) {
        await connection.rollback();
        return res.status(404).json({ message: "Commande introuvable." });
      }
      if (!ORDER_STATUS_TRANSITIONS[rows[0].status]?.includes(status)) {
        await connection.rollback();
        return res.status(409).json({ message: "Cette transition de statut n'est pas autorisée." });
      }
      const order = decodePayload(rows[0].payload);
      order.statut = status;
      await connection.execute(
        "UPDATE orders SET status = ?, payload = ? WHERE id = ?",
        [status, JSON.stringify(order), rows[0].id],
      );
      await connection.commit();
      res.json({ reference: req.params.reference, statut: status });
    } catch (error) {
      if (connection) await connection.rollback();
      console.error("Échec de mise à jour de la commande :", error);
      res.status(503).json({ message: "Impossible de mettre à jour la commande." });
    } finally {
      connection?.release();
    }
  });

  app.get("/api/admin/reservations", authenticateAdmin, requirePermission("reservations.read"), async (req, res) => {
    const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 100));
    try {
      const [rows] = await pool.execute(
        `SELECT reference, status, payload, created_at
         FROM reservations ORDER BY created_at DESC LIMIT ?`,
        [limit],
      );
      res.json(rows.map((row) => {
        const reservation = decodePayload(row.payload);
        return {
          ...reservation,
          reference: row.reference,
          statut: row.status,
          dateCreation: row.created_at,
        };
      }));
    } catch (error) {
      console.error("Échec de lecture des réservations administrateur :", error);
      res.status(503).json({ message: "Impossible de charger les réservations." });
    }
  });

  app.get("/api/admin/products", authenticateAdmin, requirePermission("products.read"), async (req, res) => {
    try {
      const [rows] = await pool.execute(
        `SELECT id, name, category, price, image_path AS imagePath,
                is_active AS isActive
         FROM products ORDER BY category, name`,
      );
      res.json(rows);
    } catch (error) {
      console.error("Échec de lecture des produits administrateur :", error);
      res.status(503).json({ message: "Impossible de charger les produits." });
    }
  });

  app.post("/api/admin/products", authenticateAdmin, requirePermission("products.manage"), async (req, res) => {
    try {
      const product = validateProduct(req.body);
      const imageFile = path.join(publicPath, product.imagePath.slice(1).replace(/\//g, path.sep));
      if (!fs.existsSync(imageFile)) {
        return res.status(400).json({ message: "Le fichier image indiqué est introuvable." });
      }
      const [result] = await pool.execute(
        `INSERT INTO products (name, category, price, image_path)
         VALUES (?, ?, ?, ?)`,
        [product.name, product.category, product.price, product.imagePath],
      );
      res.status(201).json({ id: result.insertId, ...product, isActive: true });
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "Un produit porte déjà ce nom." });
      if (error.message && !error.code) return res.status(400).json({ message: error.message });
      console.error("Échec de création du produit :", error);
      res.status(503).json({ message: "Impossible de créer le produit." });
    }
  });

  app.put("/api/admin/products/:id", authenticateAdmin, requirePermission("products.manage"), async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ message: "Identifiant produit invalide." });
    try {
      const product = validateProduct(req.body);
      const imageFile = path.join(publicPath, product.imagePath.slice(1).replace(/\//g, path.sep));
      if (!fs.existsSync(imageFile)) {
        return res.status(400).json({ message: "Le fichier image indiqué est introuvable." });
      }
      const [result] = await pool.execute(
        `UPDATE products SET name = ?, category = ?, price = ?, image_path = ?, is_active = ?
         WHERE id = ?`,
        [
          product.name,
          product.category,
          product.price,
          product.imagePath,
          req.body.isActive !== false,
          req.params.id,
        ],
      );
      if (!result.affectedRows) {
        const [rows] = await pool.execute("SELECT id FROM products WHERE id = ?", [req.params.id]);
        if (!rows.length) return res.status(404).json({ message: "Produit introuvable." });
      }
      res.json({ id: Number(req.params.id), ...product, isActive: req.body.isActive !== false });
    } catch (error) {
      if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ message: "Un produit porte déjà ce nom." });
      if (error.message && !error.code) return res.status(400).json({ message: error.message });
      console.error("Échec de modification du produit :", error);
      res.status(503).json({ message: "Impossible de modifier le produit." });
    }
  });

  app.delete("/api/admin/products/:id", authenticateAdmin, requirePermission("products.manage"), async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ message: "Identifiant produit invalide." });
    try {
      const [result] = await pool.execute(
        "UPDATE products SET is_active = FALSE WHERE id = ? AND is_active = TRUE",
        [req.params.id],
      );
      if (!result.affectedRows) return res.status(404).json({ message: "Produit actif introuvable." });
      res.json({ message: "Produit retiré du menu." });
    } catch (error) {
      console.error("Échec de retrait du produit :", error);
      res.status(503).json({ message: "Impossible de retirer le produit." });
    }
  });

  app.get("/api/admin/contact-messages", authenticateAdmin, requirePermission("contact.messages.read"), async (req, res) => {
    try {
      const [rows] = await pool.execute(
        `SELECT id, name, email, phone, subject, message, status, created_at
         FROM contact_messages ORDER BY created_at DESC LIMIT 100`,
      );
      res.json(rows);
    } catch (error) {
      console.error("Échec de lecture des messages de contact :", error);
      res.status(503).json({ message: "Impossible de charger les messages." });
    }
  });

  app.patch("/api/admin/contact-messages/:id", authenticateAdmin, requirePermission("contact.messages.manage"), async (req, res) => {
    if (!/^\d+$/.test(req.params.id) || !["new", "read", "closed"].includes(req.body?.status)) {
      return res.status(400).json({ message: "Statut ou identifiant de message invalide." });
    }
    try {
      const [result] = await pool.execute(
        "UPDATE contact_messages SET status = ? WHERE id = ?",
        [req.body.status, req.params.id],
      );
      if (!result.affectedRows) {
        const [rows] = await pool.execute("SELECT id FROM contact_messages WHERE id = ?", [req.params.id]);
        if (!rows.length) return res.status(404).json({ message: "Message introuvable." });
      }
      res.json({ id: Number(req.params.id), status: req.body.status });
    } catch (error) {
      console.error("Échec de mise à jour du message de contact :", error);
      res.status(503).json({ message: "Impossible de mettre à jour le message." });
    }
  });

  app.get("/api/admin/notifications", authenticateAdmin, requirePermission("notifications.read"), async (req, res) => {
    const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 100));
    try {
      const [rows] = await pool.execute(
        `SELECT n.id, n.entity_type, n.event_type, n.channel, n.recipient_type,
                n.recipient, n.status, n.attempts, n.provider_message_id,
                n.error_text, n.sent_at, n.next_attempt_at, n.created_at,
                COALESCE(o.reference, r.reference) AS reference,
                COALESCE(o.status, r.status) AS entity_status,
                COALESCE(o.payload, r.payload) AS payload
         FROM notification_logs n
         LEFT JOIN orders o ON n.entity_type = 'order' AND n.entity_id = o.id
         LEFT JOIN reservations r ON n.entity_type = 'reservation' AND n.entity_id = r.id
         ORDER BY n.created_at DESC, n.id DESC LIMIT ?`,
        [limit],
      );
      res.json(rows.map((row) => {
        const entity = typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload;
        return {
          id: row.id,
          type: row.entity_type,
          evenement: row.event_type,
          canal: row.channel,
          destinataireType: row.recipient_type,
          destinataire: row.recipient,
          statut: row.status,
          tentatives: row.attempts,
          reference: row.reference,
          statutEntite: row.entity_status,
          client: entity?.client?.nom || "",
          details: row.entity_type === "order"
            ? [
                `Téléphone : ${entity.client.telephone}`,
                ...entity.produits.map((product) => `${product.name} — ${product.quantity} × ${product.price} FCFA`),
                `Total provisoire : ${entity.totalProvisoire} FCFA`,
                `Réception : ${entity.client.reception}`,
                `Adresse : ${entity.client.adresse || "Retrait au restaurant"}`,
                `Paiement : ${entity.client.paiement}`,
                `Instructions : ${entity.client.commentaire || "Aucune"}`,
              ].join("\n")
            : [
                `Téléphone : ${entity.client.telephone}`,
                `Date : ${entity.date} à ${entity.heure}`,
                `Personnes : ${entity.personnes}`,
                `Occasion : ${entity.occasion || "Aucune"}`,
                `Demandes : ${entity.message || "Aucune"}`,
              ].join("\n"),
          messagePrestataire: row.provider_message_id,
          erreur: row.error_text,
          dateEnvoi: row.sent_at,
          prochaineTentative: row.next_attempt_at,
          dateCreation: row.created_at,
        };
      }));
    } catch (error) {
      console.error("Échec de lecture du journal des notifications :", error);
      res.status(503).json({ message: "Impossible de charger les notifications." });
    }
  });

  app.post("/api/admin/notifications/:id/retry", authenticateAdmin, requirePermission("notifications.retry"), async (req, res) => {
    if (!/^\d+$/.test(req.params.id)) return res.status(400).json({ message: "Identifiant invalide." });
    try {
      const [result] = await pool.execute(
        `UPDATE notification_logs
         SET status = 'pending', attempts = 0, error_text = NULL, next_attempt_at = NULL
         WHERE id = ? AND status = 'failed'`,
        [req.params.id],
      );
      if (!result.affectedRows) return res.status(409).json({ message: "Notification introuvable ou non renvoyable." });
      res.json({ message: "Nouvelle tentative mise en file d'attente." });
    } catch (error) {
      console.error("Échec de la relance de notification :", error);
      res.status(503).json({ message: "Impossible de relancer cette notification." });
    }
  });

  async function changeStatus(entityType, reference, action, res) {
    const table = entityType === "order" ? "orders" : "reservations";
    const eventType = entityType === "order"
      ? "order_cancelled"
      : action === "confirm" ? "reservation_confirmed" : "reservation_cancelled";
    const nextStatus = action === "confirm" ? "Confirmée" : "Annulée";
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [rows] = await connection.execute(
        `SELECT id, status, payload FROM ${table} WHERE reference = ? FOR UPDATE`,
        [reference],
      );
      if (!rows.length) {
        await connection.rollback();
        return res.status(404).json({ message: "Enregistrement introuvable." });
      }
      const cancellableStatuses = entityType === "reservation"
        ? ["En attente de confirmation", "Confirmée"]
        : ["En attente de confirmation", "Confirmée"];
      const canChange = action === "confirm"
        ? rows[0].status === "En attente de confirmation"
        : cancellableStatuses.includes(rows[0].status);
      if (!canChange) {
        await connection.rollback();
        return res.status(409).json({ message: "Le statut actuel ne permet pas cette action." });
      }
      const entity = typeof rows[0].payload === "string" ? JSON.parse(rows[0].payload) : rows[0].payload;
      entity.statut = nextStatus;
      await connection.execute(`UPDATE ${table} SET status = ?, payload = ? WHERE id = ?`, [
        nextStatus,
        JSON.stringify(entity),
        rows[0].id,
      ]);
      await insertNotificationRows(
        connection,
        entityType,
        rows[0].id,
        eventType,
        entity,
        getAdminEmail(),
        getAdminWhatsAppNumber(),
      );
      await connection.commit();
      return res.json({ reference, statut: nextStatus });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  app.post("/api/admin/orders/:reference/cancel", authenticateAdmin, requirePermission("orders.status.update"), async (req, res) => {
    try {
      await changeStatus("order", req.params.reference, "cancel", res);
    } catch (error) {
      console.error("Échec de l'annulation de la commande :", error);
      res.status(503).json({ message: "Impossible d'annuler cette commande." });
    }
  });

  app.post("/api/admin/reservations/:reference/:action", authenticateAdmin, requirePermission("reservations.manage"), async (req, res) => {
    if (!["confirm", "cancel"].includes(req.params.action)) return res.status(404).json({ message: "Action inconnue." });
    try {
      await changeStatus("reservation", req.params.reference, req.params.action, res);
    } catch (error) {
      console.error("Échec de la mise à jour de la réservation :", error);
      res.status(503).json({ message: "Impossible de mettre à jour la réservation." });
    }
  });

  // Toute route API inconnue doit rester en JSON, jamais renvoyer une page HTML.
  app.use("/api", (req, res) => {
    res.status(404).json({ message: "Route API introuvable." });
  });

  app.get("/", (req, res) => res.sendFile(path.join(publicPath, "index.html")));
  for (const directory of ["front-end", "img", "img-resto", "img-acceuil", "img-promo"]) {
    app.use(`/${directory}`, express.static(path.join(publicPath, directory), {
      dotfiles: "deny",
      index: false,
    }));
  }

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    console.error("Erreur HTTP :", error);
    res.status(error.status === 413 ? 413 : 400).json({
      message: error.status === 413 ? "Requête trop volumineuse." : "Requête invalide.",
    });
  });

  return app;
}

module.exports = { createApp, validateOrder, validateReservation };
