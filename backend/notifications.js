const fs = require("node:fs");
const path = require("node:path");
const nodemailer = require("nodemailer");

const MAX_ATTEMPTS = 5;

function normalizePhone(value) {
  if (typeof value !== "string") return null;
  const phone = value.trim().replace(/[\s().-]/g, "");
  if (/^0\d{8}$/.test(phone)) return `242${phone}`;
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone.slice(1) : null;
}

function isValidEmail(value) {
  return typeof value === "string" &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function formatPrice(value) {
  return `${new Intl.NumberFormat("fr-FR").format(value)} FCFA`;
}

function formatDate(value) {
  return new Intl.DateTimeFormat("fr-FR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "Africa/Brazzaville",
  }).format(new Date(value));
}

function getOrderDetails(order) {
  const lines = order.produits.map((item) =>
    `• ${item.name} — ${item.quantity} × ${formatPrice(item.price)} = ${formatPrice(item.quantity * item.price)}`,
  );
  const delivery = order.client.reception === "livraison"
    ? `${order.client.adresse}, ${order.client.quartier}${order.client.commune ? `, ${order.client.commune}` : ""}`
    : "Retrait au restaurant";

  return [
    "🍽️ NOUVELLE COMMANDE – E.M.A RESTAURANT",
    `Référence : ${order.reference}`,
    `Client : ${order.client.nom}`,
    `Téléphone : ${order.client.telephone}`,
    `Date : ${formatDate(order.date)}`,
    "Plats :",
    ...lines,
    `Sous-total : ${formatPrice(order.sousTotal)}`,
    `Livraison : ${order.fraisLivraison === null ? "À confirmer" : formatPrice(order.fraisLivraison)}`,
    `Total : ${formatPrice(order.totalProvisoire)}`,
    `Réception : ${delivery}`,
    ...(order.client.indication ? [`Point de repère : ${order.client.indication}`] : []),
    `Paiement : ${order.client.paiement}`,
    `Instructions : ${order.client.commentaire || "Aucune"}`,
  ].join("\n");
}

function getReservationDetails(reservation, eventType) {
  const heading = eventType === "reservation_confirmed"
    ? "RÉSERVATION CONFIRMÉE"
    : eventType === "reservation_cancelled"
      ? "RÉSERVATION ANNULÉE"
      : "NOUVELLE RÉSERVATION";
  return [
    `🍽️ ${heading} – E.M.A RESTAURANT`,
    `Référence : ${reservation.reference}`,
    `Client : ${reservation.client.nom}`,
    `Téléphone : ${reservation.client.telephone}`,
    `E-mail : ${reservation.client.email || "Non renseigné"}`,
    `Date demandée : ${reservation.date} à ${reservation.heure}`,
    `Nombre de personnes : ${reservation.personnes}`,
    `Occasion : ${reservation.occasion || "Aucune"}`,
    `Demandes : ${reservation.message || "Aucune"}`,
    `Statut : ${reservation.statut}`,
  ].join("\n");
}

function detailsFor(log, entity) {
  if (log.entity_type === "order") {
    const details = getOrderDetails(entity);
    return log.event_type === "order_cancelled"
      ? details.replace("NOUVELLE COMMANDE", "COMMANDE ANNULÉE")
      : details;
  }
  return getReservationDetails(entity, log.event_type);
}

function orderEmailHtml(order, customerCopy = false) {
  const itemRows = order.produits.map((item) => `
    <tr>
      <td style="padding:10px;border-bottom:1px solid #eee">${escapeHtml(item.name)}</td>
      <td style="padding:10px;text-align:center;border-bottom:1px solid #eee">${item.quantity}</td>
      <td style="padding:10px;text-align:right;border-bottom:1px solid #eee">${escapeHtml(formatPrice(item.price))}</td>
      <td style="padding:10px;text-align:right;border-bottom:1px solid #eee">${escapeHtml(formatPrice(item.price * item.quantity))}</td>
    </tr>`).join("");
  const logo = fs.existsSync(path.join(__dirname, "..", "img", "logo_ema.png"))
    ? '<img src="cid:ema-logo" alt="E.M.A RESTAURANT" width="110">'
    : "<strong>E.M.A RESTAURANT</strong>";
  const delivery = order.client.reception === "livraison"
    ? [order.client.adresse, order.client.quartier, order.client.commune].filter(Boolean).join(", ")
    : "Retrait au restaurant";

  return `<!doctype html><html lang="fr"><body style="margin:0;background:#f5f3ef;font-family:Arial,sans-serif;color:#262626">
    <div style="max-width:680px;margin:24px auto;background:#fff;border-radius:10px;overflow:hidden">
      <header style="padding:24px;background:#24201b;color:#fff">${logo}<h1 style="font-size:21px;margin:16px 0 0">${customerCopy ? "Confirmation de commande" : order.statut === "Annulée" ? "Commande annulée" : "Nouvelle commande"}</h1></header>
      <main style="padding:24px">
        <p>Référence <strong>${escapeHtml(order.reference)}</strong> · ${escapeHtml(formatDate(order.date))}</p>
        <h2 style="font-size:17px">Informations du client</h2>
        <p>${escapeHtml(order.client.nom)}<br>${escapeHtml(order.client.telephone)}${order.client.email ? `<br>${escapeHtml(order.client.email)}` : ""}</p>
        <h2 style="font-size:17px">Détails des produits</h2>
        <table style="width:100%;border-collapse:collapse"><thead><tr><th style="text-align:left;padding:10px">Plat</th><th>Qté</th><th style="text-align:right">Prix unitaire</th><th style="text-align:right">Total</th></tr></thead><tbody>${itemRows}</tbody></table>
        <p style="text-align:right">Sous-total : <strong>${escapeHtml(formatPrice(order.sousTotal))}</strong><br>Livraison : ${order.fraisLivraison === null ? "À confirmer" : escapeHtml(formatPrice(order.fraisLivraison))}<br>Total provisoire : <strong>${escapeHtml(formatPrice(order.totalProvisoire))}</strong></p>
        <p><strong>Réception :</strong> ${escapeHtml(delivery)}${order.client.indication ? `<br><strong>Point de repère :</strong> ${escapeHtml(order.client.indication)}` : ""}<br><strong>Paiement :</strong> ${escapeHtml(order.client.paiement)}<br><strong>Statut :</strong> ${escapeHtml(order.statut)}<br><strong>Instructions :</strong> ${escapeHtml(order.client.commentaire || "Aucune")}</p>
      </main>
      <footer style="padding:18px 24px;background:#f5f3ef;color:#666;font-size:12px">E.M.A RESTAURANT · Brazzaville</footer>
    </div></body></html>`;
}

function reservationEmailHtml(reservation, eventType) {
  return `<!doctype html><html lang="fr"><body style="font-family:Arial,sans-serif;color:#262626">
    <div style="max-width:640px;margin:24px auto;padding:24px;border:1px solid #eee;border-radius:10px">
      <img src="cid:ema-logo" alt="E.M.A RESTAURANT" width="110">
      <h1 style="font-size:21px">${escapeHtml(eventType === "reservation_confirmed" ? "Réservation confirmée" : eventType === "reservation_cancelled" ? "Réservation annulée" : "Nouvelle réservation")}</h1>
      <p>Référence <strong>${escapeHtml(reservation.reference)}</strong></p>
      <p><strong>Client :</strong> ${escapeHtml(reservation.client.nom)}<br>
      <strong>Téléphone :</strong> ${escapeHtml(reservation.client.telephone)}<br>
      <strong>E-mail :</strong> ${escapeHtml(reservation.client.email || "Non renseigné")}<br>
      <strong>Date et heure :</strong> ${escapeHtml(reservation.date)} à ${escapeHtml(reservation.heure)}<br>
      <strong>Personnes :</strong> ${escapeHtml(reservation.personnes)}<br>
      <strong>Occasion :</strong> ${escapeHtml(reservation.occasion || "Aucune")}<br>
      <strong>Demandes :</strong> ${escapeHtml(reservation.message || "Aucune")}<br>
      <strong>Statut :</strong> ${escapeHtml(reservation.statut)}</p>
      <p style="color:#666;font-size:12px">E.M.A RESTAURANT · Brazzaville</p>
    </div></body></html>`;
}

async function sendWhatsApp(log, body) {
  const recipient = normalizePhone(log.recipient);
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const apiVersion = process.env.WHATSAPP_API_VERSION || "v27.0";
  if (!recipient || !phoneNumberId || !accessToken) {
    throw new Error("Configuration WhatsApp invalide ou incomplète.");
  }

  const templateName = process.env.WHATSAPP_ADMIN_TEMPLATE_NAME;
  if (templateName && body.length > 1024) {
    throw new Error("Le message dépasse la limite de 1 024 caractères du modèle WhatsApp configuré.");
  }
  const message = templateName
    ? {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: recipient,
        type: "template",
        template: {
          name: templateName,
          language: { code: process.env.WHATSAPP_ADMIN_TEMPLATE_LANGUAGE || "fr" },
          components: [{
            type: "body",
            parameters: [{ type: "text", text: body }],
          }],
        },
      }
    : {
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: recipient,
        type: "text",
        text: { preview_url: false, body },
      };
  const response = await fetch(`https://graph.facebook.com/${apiVersion}/${encodeURIComponent(phoneNumberId)}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.messages?.[0]?.id) {
    const detail = result.error?.message || `Réponse HTTP ${response.status}`;
    throw new Error(`Échec WhatsApp : ${detail}`);
  }
  return result.messages[0].id;
}

async function sendEmail(log, entity) {
  const recipient = log.recipient.trim();
  if (!isValidEmail(recipient)) {
    throw new Error("Adresse e-mail du destinataire invalide.");
  }
  const { SMTP_HOST, SMTP_USER, SMTP_PASSWORD, SMTP_FROM } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASSWORD) {
    throw new Error("Configuration SMTP incomplète.");
  }

  const port = Number(process.env.SMTP_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("SMTP_PORT invalide.");
  }
  const transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port,
    secure: process.env.SMTP_SECURE === "true" || port === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
  });
  const isOrder = log.entity_type === "order";
  const customerCopy = log.recipient_type === "customer";
  const subject = isOrder
    ? customerCopy
      ? `[CONFIRMATION DE COMMANDE] E.M.A RESTAURANT – ${entity.reference}`
      : log.event_type === "order_cancelled"
        ? `[COMMANDE ANNULÉE] E.M.A RESTAURANT – ${entity.reference}`
        : `[NOUVELLE COMMANDE] E.M.A RESTAURANT – ${entity.reference}`
    : `[${log.event_type === "reservation_confirmed" ? "RÉSERVATION CONFIRMÉE" : log.event_type === "reservation_cancelled" ? "RÉSERVATION ANNULÉE" : "NOUVELLE RÉSERVATION"}] E.M.A RESTAURANT – ${entity.reference}`;
  const logoPath = path.join(__dirname, "..", "img", "logo_ema.png");
  const html = isOrder
    ? orderEmailHtml(entity, customerCopy)
    : reservationEmailHtml(entity, log.event_type);
  const result = await transporter.sendMail({
    from: SMTP_FROM || SMTP_USER,
    to: recipient,
    subject,
    text: detailsFor(log, entity),
    html,
    attachments: fs.existsSync(logoPath)
      ? [{ filename: "logo_ema.png", path: logoPath, cid: "ema-logo" }]
      : [],
  });
  if (!result.messageId ||
      !Array.isArray(result.accepted) ||
      !result.accepted.some((address) => address.toLowerCase() === recipient.toLowerCase())) {
    throw new Error("Le serveur SMTP n'a confirmé aucun destinataire.");
  }
  return result.messageId;
}

async function sendTransactionalEmail({ to, subject, text, html }) {
  if (!isValidEmail(to)) throw new Error("Adresse e-mail du destinataire invalide.");
  const { SMTP_HOST, SMTP_USER, SMTP_PASSWORD, SMTP_FROM } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASSWORD) {
    throw new Error("Configuration SMTP incomplète.");
  }
  const port = Number(process.env.SMTP_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("SMTP_PORT invalide.");
  }
  const transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port,
    secure: process.env.SMTP_SECURE === "true" || port === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASSWORD },
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 20000,
  });
  const result = await transporter.sendMail({
    from: SMTP_FROM || SMTP_USER,
    to,
    subject,
    text,
    html,
  });
  if (!result.messageId ||
      !Array.isArray(result.accepted) ||
      !result.accepted.some((address) => address.toLowerCase() === to.toLowerCase())) {
    throw new Error("Le serveur SMTP n'a confirmé aucun destinataire.");
  }
  return result.messageId;
}

async function getEntity(pool, log) {
  const table = log.entity_type === "order" ? "orders" : "reservations";
  const [rows] = await pool.execute(
    `SELECT payload, status FROM ${table} WHERE id = ?`,
    [log.entity_id],
  );
  if (!rows.length) throw new Error("Enregistrement associé introuvable.");
  const entity = typeof rows[0].payload === "string"
    ? JSON.parse(rows[0].payload)
    : rows[0].payload;
  entity.statut = rows[0].status;
  return entity;
}

async function deliver(pool, log) {
  const entity = await getEntity(pool, log);
  const providerMessageId = log.channel === "whatsapp"
    ? await sendWhatsApp(log, detailsFor(log, entity))
    : await sendEmail(log, entity);
  await pool.execute(
    `UPDATE notification_logs
     SET status = 'sent', provider_message_id = ?, sent_at = CURRENT_TIMESTAMP,
         error_text = NULL, next_attempt_at = NULL
     WHERE id = ?`,
    [providerMessageId, log.id],
  );
}

function createNotificationWorker(pool) {
  let timer;
  let active = false;

  async function runBatch() {
    if (active) return;
    active = true;
    try {
      const connection = await pool.getConnection();
      let rows;
      try {
        await connection.beginTransaction();
        [rows] = await connection.query(
          `SELECT * FROM notification_logs
           WHERE status = 'pending'
              OR (status = 'failed' AND attempts < ? AND next_attempt_at <= CURRENT_TIMESTAMP)
           ORDER BY created_at, id
           LIMIT 10 FOR UPDATE SKIP LOCKED`,
          [MAX_ATTEMPTS],
        );
        if (rows.length) {
          const ids = rows.map((row) => row.id);
          await connection.query(
            `UPDATE notification_logs SET status = 'processing', attempts = attempts + 1
             WHERE id IN (?)`,
            [ids],
          );
          rows.forEach((row) => { row.attempts += 1; });
        }
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }

      for (const row of rows || []) {
        try {
          await deliver(pool, row);
        } catch (error) {
          const delaySeconds = Math.min(3600, 15 * (2 ** (row.attempts - 1)));
          const retryAt = row.attempts < MAX_ATTEMPTS
            ? new Date(Date.now() + delaySeconds * 1000)
            : null;
          await pool.execute(
            `UPDATE notification_logs
             SET status = 'failed', error_text = ?, next_attempt_at = ?
             WHERE id = ?`,
            [String(error.message || error).slice(0, 4000), retryAt, row.id],
          );
          console.error(`Échec notification ${row.id} (${row.channel}) :`, error.message || error);
        }
      }
    } catch (error) {
      console.error("Erreur du traitement des notifications :", error);
    } finally {
      active = false;
    }
  }

  return {
    start() {
      timer = setInterval(runBatch, 1000);
      timer.unref();
      pool.execute(
        `UPDATE notification_logs
         SET status = 'pending', next_attempt_at = NULL
         WHERE status = 'processing' AND updated_at < DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 5 MINUTE)`,
      ).then(runBatch).catch((error) => {
        console.error("Impossible de récupérer les notifications interrompues :", error);
      });
    },
    stop() {
      if (timer) clearInterval(timer);
    },
    runBatch,
  };
}

module.exports = {
  createNotificationWorker,
  escapeHtml,
  isValidEmail,
  normalizePhone,
  orderEmailHtml,
  getOrderDetails,
  getReservationDetails,
  sendTransactionalEmail,
};
