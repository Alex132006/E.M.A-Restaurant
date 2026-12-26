document.addEventListener("DOMContentLoaded", async () => {
  const message = document.getElementById("account-message");
  const ordersContainer = document.getElementById("orders");
  const reservationsContainer = document.getElementById("reservations");

  async function api(url, options = {}) {
    const response = await fetch(url, {
      ...options,
      credentials: "same-origin",
      headers: { ...options.headers, "Content-Type": "application/json" },
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || "Une erreur est survenue.");
    return data;
  }

  function displayMessage(text, type) {
    message.textContent = text;
    message.className = type || "";
  }

  function addText(parent, tag, text, className) {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  function renderRecords(container, records, kind) {
    container.replaceChildren();
    if (!records.length) {
      addText(container, "p", kind === "order"
        ? "Aucune commande associée à ce compte pour le moment."
        : "Aucune réservation associée à ce compte pour le moment.", "empty");
      return;
    }

    records.forEach((record) => {
      const card = document.createElement("article");
      card.className = "record-card";
      addText(card, "h3", `${kind === "order" ? "Commande" : "Réservation"} ${record.reference}`);
      if (kind === "order") {
        addText(card, "p", `Total : ${new Intl.NumberFormat("fr-FR").format(record.total)} FCFA`);
        addText(card, "p", `Réception : ${record.reception === "livraison" ? "Livraison" : "Retrait au restaurant"}`);
        addText(card, "p", `Plats : ${record.produits.map((item) => `${item.name} × ${item.quantity}`).join(", ")}`);
        addText(card, "p", `Statut : ${record.statut}`, "status");
        addText(card, "p", `Créée le ${new Date(record.date).toLocaleString("fr-FR")}`);
      } else {
        addText(card, "p", `Le ${record.date} à ${record.heure} · ${record.personnes} personne(s)`);
        addText(card, "p", `Statut : ${record.statut}`, "status");
      }
      container.appendChild(card);
    });
  }

  try {
    const { user } = await api("/api/auth/me");
    document.getElementById("customer-name").textContent = user.prenom;
    document.getElementById("first-name").value = user.prenom;
    document.getElementById("last-name").value = user.nom;
    document.getElementById("phone").value = user.telephone;
    document.getElementById("account-email").value = user.email;
    const [orders, reservations] = await Promise.all([
      api("/api/account/orders"),
      api("/api/account/reservations"),
    ]);
    renderRecords(ordersContainer, orders, "order");
    renderRecords(reservationsContainer, reservations, "reservation");
  } catch (error) {
    if (error.message === "Connexion client requise.") {
      window.location.href = "/front-end/html/connexion/conexion.html";
      return;
    }
    displayMessage(error.message, "error");
  }

  document.getElementById("profile-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const { user } = await api("/api/account/profile", {
        method: "PATCH",
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      document.getElementById("customer-name").textContent = user.prenom;
      displayMessage("Votre profil a été mis à jour.", "success");
    } catch (error) {
      displayMessage(error.message, "error");
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("password-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(form));
      const result = await api("/api/account/password", {
        method: "PUT",
        body: JSON.stringify(data),
      });
      form.reset();
      displayMessage(result.message, "success");
    } catch (error) {
      displayMessage(error.message, "error");
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("logout").addEventListener("click", async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
      window.location.href = "/front-end/html/connexion/conexion.html";
    } catch (error) {
      displayMessage(error.message, "error");
    }
  });
});
