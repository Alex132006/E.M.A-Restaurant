document.addEventListener("DOMContentLoaded", () => {
  const message = document.getElementById("admin-message");
  const authPanel = document.getElementById("authentication");
  const authForm = document.getElementById("auth-form");
  const dashboard = document.getElementById("kitchen-dashboard");
  const ordersList = document.getElementById("orders-list");
  const logoutButton = document.getElementById("logout");
  let currentUser = null;
  let refreshTimer = null;
  let loadPromise = null;

  function report(text, type = "") {
    message.textContent = text;
    message.className = type;
  }

  async function api(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      // Le cookie de session employé est HttpOnly : le navigateur l'envoie sans l'exposer au JavaScript.
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        ...options.headers,
        "Content-Type": "application/json",
      },
    });
    const contentType = response.headers.get("content-type") || "";
    const text = await response.text();
    let result = null;
    if (contentType.includes("application/json")) {
      try {
        result = text ? JSON.parse(text) : null;
      } catch (error) {
        throw new Error("Le serveur a renvoyé une réponse JSON invalide.");
      }
    }
    if (!response.ok) {
      const error = new Error(
        result?.message ||
        (contentType.includes("text/html")
          ? "Réponse inattendue du serveur. Vérifiez que Node.js est démarré avec la dernière version."
          : "Erreur lors de la requête."),
      );
      error.status = response.status;
      throw error;
    }
    if (!result || typeof result !== "object") {
      throw new Error("Le serveur n'a pas renvoyé une réponse JSON valide.");
    }
    return result;
  }

  function hasKitchenAccess(user) {
    // Ce contrôle adapte l'interface ; les routes API refont toujours la vérification côté serveur.
    return user.roles.includes("ADMIN") ||
      user.permissions.includes("kitchen.orders.read");
  }

  function canUpdateOrders(user) {
    return user.roles.includes("ADMIN") ||
      user.permissions.includes("kitchen.orders.update");
  }

  function addText(parent, tag, text, className = "") {
    const element = document.createElement(tag);
    // textContent affiche les données de commande comme du texte, sans interpréter de HTML.
    element.textContent = text || "—";
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  function renderOrders(orders) {
    ordersList.replaceChildren();
    if (!orders.length) {
      addText(ordersList, "p", "Aucune commande à préparer.", "empty");
      return;
    }

    orders.forEach((order) => {
      const card = document.createElement("article");
      card.className = "record-card";
      addText(card, "h3", `Commande ${order.reference}`);
      addText(card, "p", `Statut : ${order.status}`);
      addText(card, "p", `Reçue le ${new Date(order.createdAt).toLocaleString("fr-FR")}`);
      addText(
        card,
        "p",
        order.reception === "livraison" ? "À préparer pour livraison" : "À préparer pour retrait",
      );

      const items = document.createElement("ul");
      order.items.forEach((item) => {
        addText(items, "li", `${item.quantity} × ${item.name}`);
      });
      card.appendChild(items);

      if (order.instructions) {
        addText(card, "p", `Instructions : ${order.instructions}`);
      }

      const nextAction = order.status === "Confirmée"
        ? "Commencer la préparation"
        : order.status === "En préparation"
          ? "Marquer prête"
          : "";
      if (nextAction && canUpdateOrders(currentUser)) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = nextAction;
        button.addEventListener("click", async () => {
          button.disabled = true;
          try {
            await api(`/api/kitchen/orders/${encodeURIComponent(order.reference)}/advance`, {
              method: "POST",
            });
            await loadOrders();
            report(`Commande ${order.reference} mise à jour.`, "success");
          } catch (error) {
            report(error.message, "error");
            button.disabled = false;
            if (error.status === 409) await loadOrders();
          }
        });
        card.appendChild(button);
      }

      ordersList.appendChild(card);
    });
  }

  async function loadOrders() {
    // Le bouton et l'actualisation périodique peuvent se déclencher ensemble : ne garder qu'une requête.
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      try {
        const orders = await api("/api/kitchen/orders");
        renderOrders(orders);
        report(`${orders.length} commande(s) dans la file cuisine.`);
      } catch (error) {
        report(error.message, "error");
        if (error.status === 401 || error.status === 403) {
          dashboard.hidden = true;
          authPanel.hidden = false;
          if (refreshTimer) window.clearInterval(refreshTimer);
          refreshTimer = null;
        }
      } finally {
        loadPromise = null;
      }
    })();
    return loadPromise;
  }

  function startRefresh() {
    if (refreshTimer) window.clearInterval(refreshTimer);
    refreshTimer = window.setInterval(() => {
      // Éviter les appels périodiques lorsque l'onglet n'est pas visible.
      if (document.visibilityState === "visible") loadOrders();
    }, 15000);
  }

  async function openKitchen(user) {
    currentUser = user;
    logoutButton.hidden = false;
    // Un rôle sans la permission cuisine garde la session, mais ne voit pas la file.
    if (!hasKitchenAccess(user)) {
      authPanel.hidden = false;
      dashboard.hidden = true;
      report("Ce compte ne possède pas la permission d'accès à la cuisine.", "error");
      return;
    }

    authPanel.hidden = true;
    dashboard.hidden = false;
    await loadOrders();
    startRefresh();
  }

  authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = authForm.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const result = await api("/api/staff/auth/login", {
        method: "POST",
        body: JSON.stringify({
          email: document.getElementById("staff-email").value.trim(),
          password: document.getElementById("staff-password").value,
        }),
      });
      document.getElementById("staff-password").value = "";
      await openKitchen(result.user);
    } catch (error) {
      report(error.message, "error");
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("refresh").addEventListener("click", loadOrders);
  logoutButton.addEventListener("click", async () => {
    try {
      await api("/api/staff/auth/logout", { method: "POST" });
      currentUser = null;
      if (refreshTimer) window.clearInterval(refreshTimer);
      refreshTimer = null;
      dashboard.hidden = true;
      authPanel.hidden = false;
      logoutButton.hidden = true;
      ordersList.replaceChildren();
      report("Session fermée.");
    } catch (error) {
      report(error.message, "error");
    }
  });

  api("/api/staff/auth/me").then(({ user }) => {
    currentUser = user;
    return openKitchen(user);
  }).catch((error) => {
    if (error.status !== 401) report(error.message, "error");
  });
});
