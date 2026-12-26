document.addEventListener("DOMContentLoaded", () => {
  const tokenKey = "emaAdminDashboardToken";
  const message = document.getElementById("message");
  const rows = document.getElementById("notifications");
  let legacyPrompted = false;

  async function api(url, options = {}) {
    const headers = {
      ...options.headers,
      "Content-Type": "application/json"
    };
    const token = sessionStorage.getItem(tokenKey);
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(url, {
      ...options,
      credentials: "same-origin",
      headers
    });
    const data = await response.json();
    if (response.status === 401) sessionStorage.removeItem(tokenKey);
    if (!response.ok) {
      const error = new Error(data.message || "Erreur lors de la requête.");
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function cell(row, text) {
    const element = document.createElement("td");
    element.textContent = text || "—";
    row.appendChild(element);
    return element;
  }

  async function updateStatus(item, action) {
    const resource = item.type === "order"
      ? `/api/admin/orders/${encodeURIComponent(item.reference)}/cancel`
      : `/api/admin/reservations/${encodeURIComponent(item.reference)}/${action}`;
    await api(resource, { method: "POST" });
    await load();
  }

  function actionButton(parent, label, callback) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await callback();
      } catch (error) {
        message.textContent = error.message;
        message.className = "error";
        button.disabled = false;
      }
    });
    parent.appendChild(button);
  }

  async function load() {
    message.textContent = "Chargement…";
    message.className = "";
    rows.replaceChildren();
    try {
      const notifications = await api("/api/admin/notifications?limit=200");
      notifications.forEach((item) => {
        const row = document.createElement("tr");
        cell(row, item.dateEnvoi ? new Date(item.dateEnvoi).toLocaleString("fr-FR") : new Date(item.dateCreation).toLocaleString("fr-FR"));
        cell(row, `${item.evenement} (${item.type})`);
        cell(row, item.reference);
        cell(row, item.client);
        cell(row, `${item.canal} · ${item.destinataireType}: ${item.destinataire}`);
        const status = cell(row, item.statut);
        status.className = item.statut === "sent" ? "sent" : item.statut === "failed" ? "error" : "";
        const detailsCell = cell(row, "");
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        const content = document.createElement("pre");
        summary.textContent = "Voir";
        content.textContent = item.details;
        details.append(summary, content);
        detailsCell.appendChild(details);
        const error = item.erreur ? `${item.tentatives} · ${item.erreur}` : `${item.tentatives} tentative(s)`;
        cell(row, error);
        const actions = cell(row, "");
        actions.className = "actions";

        if (item.statut === "failed") {
          actionButton(actions, "Renvoyer", async () => {
            await api(`/api/admin/notifications/${encodeURIComponent(item.id)}/retry`, { method: "POST" });
            await load();
          });
        }
        if (item.destinataireType === "admin" && item.type === "order" &&
            item.evenement === "order_created" && item.statutEntite === "En attente de confirmation") {
          actionButton(actions, "Annuler commande", () => updateStatus(item, "cancel"));
        }
        if (item.destinataireType === "admin" && item.type === "reservation" &&
            item.evenement === "reservation_created" && item.statutEntite === "En attente de confirmation") {
          actionButton(actions, "Confirmer réservation", () => updateStatus(item, "confirm"));
          actionButton(actions, "Annuler réservation", () => updateStatus(item, "cancel"));
        }
        if (item.destinataireType === "admin" && item.type === "reservation" &&
            item.evenement === "reservation_confirmed" && item.statutEntite === "Confirmée") {
          actionButton(actions, "Annuler réservation", () => updateStatus(item, "cancel"));
        }
        rows.appendChild(row);
      });
      message.textContent = `${notifications.length} notification(s) affichée(s).`;
    } catch (error) {
      if (error.status === 401 && !sessionStorage.getItem(tokenKey) && !legacyPrompted) {
        legacyPrompted = true;
        const token = window.prompt("Connexion employé requise. Jeton administrateur historique (si encore activé) :");
        if (token) {
          sessionStorage.setItem(tokenKey, token.trim());
          await load();
          return;
        }
      }
      message.textContent = error.message;
      message.className = "error";
    }
  }

  document.getElementById("refresh").addEventListener("click", load);
  document.getElementById("logout").addEventListener("click", async () => {
    try {
      await api("/api/staff/auth/logout", { method: "POST" });
    } catch (error) {
      message.textContent = error.message;
      message.className = "error";
    }
    sessionStorage.removeItem(tokenKey);
    rows.replaceChildren();
    message.textContent = "Session fermée.";
  });
  load();
});
