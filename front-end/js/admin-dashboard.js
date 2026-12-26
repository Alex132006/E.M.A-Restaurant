document.addEventListener("DOMContentLoaded", () => {
  const tokenKey = "emaAdminDashboardToken";
  const message = document.getElementById("admin-message");
  const authForm = document.getElementById("auth-form");
  const tokenInput = document.getElementById("admin-token");
  const staffEmailInput = document.getElementById("staff-email");
  const staffPasswordInput = document.getElementById("staff-password");
  const dashboard = document.getElementById("dashboard");
  let currentUser = null;
  let roleRecords = [];
  let permissionRecords = [];

  function report(text, type = "") {
    message.textContent = text;
    message.className = type;
  }

  async function api(url, options = {}) {
    const headers = {
      ...options.headers,
      "Content-Type": "application/json",
    };
    const token = sessionStorage.getItem(tokenKey);
    if (token) headers.Authorization = `Bearer ${token}`;
    else delete headers.Authorization;
    const response = await fetch(url, {
      ...options,
      credentials: "same-origin",
      headers,
    });
    const result = await response.json();
    if (response.status === 401) sessionStorage.removeItem(tokenKey);
    if (!response.ok) {
      const error = new Error(result.message || "Erreur lors de la requête.");
      error.status = response.status;
      throw error;
    }
    return result;
  }

  function addText(parent, tag, text, className) {
    const element = document.createElement(tag);
    element.textContent = text || "—";
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  function action(parent, label, callback, className = "") {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    if (className) button.className = className;
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await callback();
      } catch (error) {
        report(error.message, "error");
        button.disabled = false;
      }
    });
    parent.appendChild(button);
    return button;
  }

  function renderOrders(records) {
    const container = document.getElementById("orders-list");
    container.replaceChildren();
    if (!records.length) return addText(container, "p", "Aucune commande.", "empty");
    records.forEach((record) => {
      const card = document.createElement("article");
      card.className = "record-card";
      addText(card, "h3", `Commande ${record.reference} · ${record.statut}`);
      addText(card, "p", `${record.client.nom} · ${record.client.telephone} · ${record.client.email || "E-mail non renseigné"}`);
      addText(card, "p", record.produits.map((item) => `${item.name} × ${item.quantity} (${new Intl.NumberFormat("fr-FR").format(item.price)} FCFA)`).join(" · "));
      const delivery = record.client.reception === "livraison"
        ? `${record.client.adresse}, ${record.client.quartier}${record.client.commune ? `, ${record.client.commune}` : ""}${record.client.indication ? ` · Repère : ${record.client.indication}` : ""}`
        : "Retrait au restaurant";
      const shipping = record.fraisLivraison === null || record.fraisLivraison === undefined
        ? "À confirmer"
        : `${new Intl.NumberFormat("fr-FR").format(record.fraisLivraison)} FCFA`;
      addText(card, "p", `Réception : ${delivery} · Frais : ${shipping}`);
      addText(card, "p", `Paiement : ${record.client.paiement} · Instructions : ${record.client.commentaire || "Aucune"}`);
      addText(card, "p", `Total provisoire : ${new Intl.NumberFormat("fr-FR").format(record.total)} FCFA`);
      addText(card, "p", `Créée le ${new Date(record.date).toLocaleString("fr-FR")}`);
      if (hasPermission("orders.status.update")) {
        const controls = document.createElement("div");
        controls.className = "record-actions";
        const select = document.createElement("select");
        [
          "En attente de confirmation", "Confirmée", "En préparation", "Prête",
          ...(record.client.reception === "livraison" ? ["En cours de livraison"] : []),
          "Terminée", "Annulée",
        ].forEach((status) => {
          const option = document.createElement("option");
          option.value = status;
          option.textContent = status;
          select.appendChild(option);
        });
        select.value = record.statut;
        select.disabled = ["Terminée", "Annulée"].includes(record.statut);
        select.addEventListener("change", async () => {
          select.disabled = true;
          try {
            await api(`/api/admin/orders/${encodeURIComponent(record.reference)}/status`, {
              method: "PATCH",
              body: JSON.stringify({ status: select.value }),
            });
            await loadOrders();
            report("Statut de commande mis à jour.", "success");
          } catch (error) {
            report(error.message, "error");
            select.value = record.statut;
          } finally {
            select.disabled = false;
          }
        });
        controls.appendChild(select);
        card.appendChild(controls);
      }
      container.appendChild(card);
    });
  }

  function renderReservations(records) {
    const container = document.getElementById("reservations-list");
    container.replaceChildren();
    if (!records.length) return addText(container, "p", "Aucune réservation.", "empty");
    records.forEach((record) => {
      const card = document.createElement("article");
      card.className = "record-card";
      addText(card, "h3", `Réservation ${record.reference} · ${record.statut}`);
      addText(card, "p", `${record.client.nom} · ${record.client.telephone} · ${record.client.email || "E-mail non renseigné"}`);
      addText(card, "p", `${record.date} à ${record.heure} · ${record.personnes} personne(s)`);
      if (record.occasion) addText(card, "p", `Occasion : ${record.occasion}`);
      if (record.message) addText(card, "p", `Demande : ${record.message}`);
      if (hasPermission("reservations.manage")) {
        const controls = document.createElement("div");
        controls.className = "record-actions";
        if (record.statut === "En attente de confirmation") {
          action(controls, "Confirmer", () => updateReservation(record.reference, "confirm"));
        }
        if (["En attente de confirmation", "Confirmée"].includes(record.statut)) {
          action(controls, "Annuler", () => updateReservation(record.reference, "cancel"), "secondary");
        }
        card.appendChild(controls);
      }
      container.appendChild(card);
    });
  }

  function renderProducts(records) {
    const container = document.getElementById("products-list");
    container.replaceChildren();
    if (!records.length) return addText(container, "p", "Aucun produit dans le catalogue.", "empty");
    records.forEach((product) => {
      const card = document.createElement("article");
      card.className = "record-card";
      addText(card, "h3", product.name);
      addText(card, "p", `${product.category} · ${new Intl.NumberFormat("fr-FR").format(product.price)} FCFA · ${product.isActive ? "Visible" : "Masqué"}`);
      addText(card, "p", product.imagePath);
      if (hasPermission("products.manage")) {
        const controls = document.createElement("div");
        controls.className = "record-actions";
        action(controls, "Modifier", () => {
          document.getElementById("product-id").value = product.id;
          document.getElementById("product-name").value = product.name;
          document.getElementById("product-category").value = product.category;
          document.getElementById("product-price").value = product.price;
          document.getElementById("product-image").value = product.imagePath;
          document.getElementById("product-active").checked = Boolean(product.isActive);
          document.getElementById("product-name").focus();
        }, "secondary");
        if (product.isActive) {
          action(controls, "Retirer du menu", async () => {
            await api(`/api/admin/products/${product.id}`, { method: "DELETE" });
            await loadProducts();
            report("Produit retiré du menu.", "success");
          });
        }
        card.appendChild(controls);
      }
      container.appendChild(card);
    });
  }

  function renderMessages(records) {
    const container = document.getElementById("messages-list");
    container.replaceChildren();
    if (!records.length) return addText(container, "p", "Aucun message reçu.", "empty");
    records.forEach((record) => {
      const card = document.createElement("article");
      card.className = "record-card";
      addText(card, "h3", `${record.subject} · ${record.status}`);
      addText(card, "p", `${record.name} · ${record.email} · ${record.phone || "Sans téléphone"}`);
      addText(card, "p", new Date(record.created_at).toLocaleString("fr-FR"));
      addText(card, "pre", record.message);
      if (hasPermission("contact.messages.manage")) {
        const controls = document.createElement("div");
        controls.className = "record-actions";
        const select = document.createElement("select");
        [["new", "Nouveau"], ["read", "Lu"], ["closed", "Traité"]].forEach(([value, label]) => {
          const option = document.createElement("option");
          option.value = value;
          option.textContent = label;
          select.appendChild(option);
        });
        select.value = record.status;
        select.addEventListener("change", async () => {
          select.disabled = true;
          try {
            await api(`/api/admin/contact-messages/${record.id}`, {
              method: "PATCH",
              body: JSON.stringify({ status: select.value }),
            });
            await loadMessages();
            report("Statut du message mis à jour.", "success");
          } catch (error) {
            report(error.message, "error");
            select.value = record.status;
          } finally {
            select.disabled = false;
          }
        });
        controls.appendChild(select);
        card.appendChild(controls);
      }
      container.appendChild(card);
    });
  }

  async function loadOrders() { renderOrders(await api("/api/admin/orders")); }
  async function loadReservations() { renderReservations(await api("/api/admin/reservations")); }
  async function loadProducts() { renderProducts(await api("/api/admin/products")); }
  async function loadMessages() { renderMessages(await api("/api/admin/contact-messages")); }
  async function loadEmployees() { renderEmployees(await api("/api/admin/employees")); }

  function hasPermission(permission) {
    return currentUser?.roles?.includes("ADMIN") ||
      currentUser?.permissions?.includes("*") ||
      currentUser?.permissions?.includes(permission);
  }

  async function loadRoles() {
    const result = await api("/api/admin/roles");
    roleRecords = result.roles;
    permissionRecords = result.permissions;
    const employeeRoles = document.getElementById("employee-roles");
    employeeRoles.replaceChildren();
    roleRecords.filter((role) => role.code !== "CLIENT" &&
      (role.code !== "ADMIN" || currentUser?.roles?.includes("ADMIN"))).forEach((role) => {
      const option = document.createElement("option");
      option.value = role.code;
      option.textContent = role.name;
      employeeRoles.appendChild(option);
    });

    const editableRoles = roleRecords.filter((role) => role.code !== "ADMIN");
    const roleSelect = document.getElementById("role-select");
    roleSelect.replaceChildren();
    editableRoles.forEach((role) => {
      const option = document.createElement("option");
      option.value = role.code;
      option.textContent = role.name;
      roleSelect.appendChild(option);
    });
    renderRolePermissions();
  }

  function renderRolePermissions() {
    const role = roleRecords.find((item) => item.code === document.getElementById("role-select").value);
    const container = document.getElementById("role-permissions-list");
    container.replaceChildren();
    if (!role) return;
    permissionRecords.forEach((permission) => {
      const label = document.createElement("label");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.value = permission.code;
      checkbox.checked = role.permissions.some((item) => item.code === permission.code);
      checkbox.disabled = permission.code === "roles.manage";
      checkbox.style.width = "auto";
      checkbox.style.minHeight = "auto";
      label.append(checkbox, document.createTextNode(` ${permission.code} — ${permission.description}`));
      container.appendChild(label);
    });
  }

  function resetEmployeeForm() {
    const form = document.getElementById("employee-form");
    form.reset();
    document.getElementById("employee-id").value = "";
    document.getElementById("employee-password").required = true;
    document.getElementById("employee-submit").textContent = "Créer l'employé";
  }

  function renderEmployees(records) {
    const container = document.getElementById("employees-list");
    container.replaceChildren();
    if (!records.length) return addText(container, "p", "Aucun compte employé.", "empty");
    records.forEach((employee) => {
      const card = document.createElement("article");
      card.className = "record-card";
      addText(card, "h3", `${employee.firstName} ${employee.lastName} · ${employee.isActive ? "Actif" : "Désactivé"}`);
      addText(card, "p", `${employee.email} · ${employee.phone || "Sans téléphone"}`);
      addText(card, "p", `Rôles : ${employee.roles.join(", ") || "Aucun"}`);
      if (employee.employeeCode) addText(card, "p", `Code employé : ${employee.employeeCode}`);
      if (hasPermission("employees.manage") &&
          (!employee.roles.includes("ADMIN") || currentUser?.roles?.includes("ADMIN"))) {
        const controls = document.createElement("div");
        controls.className = "record-actions";
        action(controls, "Modifier", () => {
          document.getElementById("employee-id").value = employee.id;
          document.getElementById("employee-first-name").value = employee.firstName;
          document.getElementById("employee-last-name").value = employee.lastName;
          document.getElementById("employee-email").value = employee.email;
          document.getElementById("employee-phone").value = employee.phone || "";
          document.getElementById("employee-code").value = employee.employeeCode || "";
          document.getElementById("employee-password").required = false;
          document.getElementById("employee-submit").textContent = "Enregistrer les modifications";
          [...document.getElementById("employee-roles").options].forEach((option) => {
            option.selected = employee.roles.includes(option.value);
          });
          document.getElementById("employee-first-name").focus();
        }, "secondary");
        action(controls, employee.isActive ? "Désactiver" : "Réactiver", async () => {
          await api(`/api/admin/employees/${employee.id}`, {
            method: "PATCH",
            body: JSON.stringify({ isActive: !employee.isActive }),
          });
          await loadEmployees();
          report("État du compte mis à jour.", "success");
        });
        action(controls, "Réinitialiser le mot de passe", async () => {
          const password = window.prompt("Nouveau mot de passe (8 caractères minimum, avec lettre et chiffre)");
          if (password === null) return;
          await api(`/api/admin/employees/${employee.id}/password-reset`, {
            method: "POST",
            body: JSON.stringify({ password }),
          });
          report("Mot de passe réinitialisé et sessions révoquées.", "success");
        }, "secondary");
        card.appendChild(controls);
      }
      container.appendChild(card);
    });
  }

  async function updateReservation(reference, status) {
    await api(`/api/admin/reservations/${encodeURIComponent(reference)}/${status}`, { method: "POST" });
    await loadReservations();
    report("Statut de réservation mis à jour et notification mise en file d'attente.", "success");
  }

  async function openDashboard() {
    if (!sessionStorage.getItem(tokenKey) && !currentUser) {
      const result = await api("/api/staff/auth/me");
      currentUser = result.user;
    }
    document.getElementById("authentication").hidden = true;
    document.getElementById("logout").hidden = false;
    dashboard.hidden = false;
    report("Chargement des données…");
    try {
      const sectionPermissions = [
        ["orders", "orders.read"],
        ["reservations", "reservations.read"],
        ["products", "products.read"],
        ["messages", "contact.messages.read"],
      ];
      sectionPermissions.forEach(([section, permission]) => {
        document.getElementById(section).hidden = !hasPermission(permission);
      });
      const loaders = [
        ["commandes", "orders.read", loadOrders],
        ["réservations", "reservations.read", loadReservations],
        ["produits", "products.read", loadProducts],
        ["messages", "contact.messages.read", loadMessages],
      ].filter(([, permission]) => hasPermission(permission));
      const results = await Promise.allSettled(loaders.map(([, , load]) => load()));
      const sectionNames = loaders.map(([name]) => name);
      let managementFailed = false;
      document.getElementById("employees").hidden = !hasPermission("employees.read");
      document.getElementById("employee-form").hidden = !hasPermission("employees.manage");
      document.getElementById("product-form").hidden = !hasPermission("products.manage");
      document.getElementById("role-permissions").hidden =
        !hasPermission("roles.manage") || !currentUser?.roles?.includes("ADMIN");
      if (hasPermission("employees.read")) {
        const managementResults = await Promise.allSettled([
          loadRoles(),
          ...(hasPermission("employees.read") ? [loadEmployees()] : []),
        ]);
        managementFailed = managementResults.some((result) => result.status === "rejected");
      }
      const failed = results
        .map((result, index) => result.status === "rejected" ? sectionNames[index] : null)
        .filter(Boolean);
      if (failed.length) {
        const rejected = results.find((result) => result.status === "rejected");
        const failureMessage = rejected.reason.message;
        if (/authentification|session employé|jeton administrateur/i.test(failureMessage)) {
          sessionStorage.removeItem(tokenKey);
          currentUser = null;
          dashboard.hidden = true;
          document.getElementById("authentication").hidden = false;
          document.getElementById("logout").hidden = true;
          report(failureMessage, "error");
          return;
        }
        report(`Certaines données ne sont pas disponibles : ${failed.join(", ")}. Vérifiez le schéma et réessayez.`, "error");
      } else {
        report(
          managementFailed ? "Impossible de charger les comptes et rôles." : "Tableau de bord chargé.",
          managementFailed ? "error" : "success",
        );
      }
    } catch (error) {
      document.getElementById("authentication").hidden = false;
      dashboard.hidden = true;
      report(error.message, "error");
    }
  }

  authForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const token = tokenInput.value.trim();
    if (token) {
      sessionStorage.setItem(tokenKey, token);
    } else {
      sessionStorage.removeItem(tokenKey);
      try {
        const result = await api("/api/staff/auth/login", {
          method: "POST",
          body: JSON.stringify({
            email: staffEmailInput.value.trim(),
            password: staffPasswordInput.value,
          }),
        });
        currentUser = result.user;
        staffPasswordInput.value = "";
      } catch (error) {
        report(error.message, "error");
        return;
      }
    }
    try {
      await openDashboard();
    } catch (error) {
      report(error.message, "error");
    }
  });

  document.querySelectorAll(".refresh").forEach((button) => {
    button.addEventListener("click", async () => {
      const loaders = { orders: loadOrders, reservations: loadReservations, products: loadProducts, messages: loadMessages, employees: async () => { await loadEmployees(); await loadRoles(); } };
      try {
        await loaders[button.dataset.load]();
        report("Données actualisées.", "success");
      } catch (error) {
        report(error.message, "error");
      }
    });
  });

  document.getElementById("employee-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const id = document.getElementById("employee-id").value;
    const selectedRoles = [...document.getElementById("employee-roles").selectedOptions].map((option) => option.value);
    const employee = {
      firstName: document.getElementById("employee-first-name").value.trim(),
      lastName: document.getElementById("employee-last-name").value.trim(),
      email: document.getElementById("employee-email").value.trim(),
      phone: document.getElementById("employee-phone").value.trim(),
      employeeCode: document.getElementById("employee-code").value.trim(),
      roles: selectedRoles,
    };
    if (!id) employee.password = document.getElementById("employee-password").value;
    const button = document.getElementById("employee-submit");
    button.disabled = true;
    try {
      await api(id ? `/api/admin/employees/${id}` : "/api/admin/employees", {
        method: id ? "PATCH" : "POST",
        body: JSON.stringify(employee),
      });
      resetEmployeeForm();
      await loadEmployees();
      report(id ? "Compte employé modifié." : "Compte employé créé.", "success");
    } catch (error) {
      report(error.message, "error");
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("employee-reset").addEventListener("click", resetEmployeeForm);
  document.getElementById("role-select").addEventListener("change", renderRolePermissions);
  document.getElementById("save-role-permissions").addEventListener("click", async () => {
    const roleCode = document.getElementById("role-select").value;
    const permissions = [...document.querySelectorAll("#role-permissions-list input:checked")]
      .map((checkbox) => checkbox.value);
    try {
      await api(`/api/admin/roles/${encodeURIComponent(roleCode)}/permissions`, {
        method: "PUT",
        body: JSON.stringify({ permissions }),
      });
      await loadRoles();
      document.getElementById("role-select").value = roleCode;
      renderRolePermissions();
      report("Permissions du rôle mises à jour.", "success");
    } catch (error) {
      report(error.message, "error");
    }
  });

  const productForm = document.getElementById("product-form");
  productForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const id = document.getElementById("product-id").value;
    const button = productForm.querySelector('button[type="submit"]');
    button.disabled = true;
    const product = {
      name: document.getElementById("product-name").value.trim(),
      category: document.getElementById("product-category").value.trim(),
      price: Number(document.getElementById("product-price").value),
      imagePath: document.getElementById("product-image").value.trim(),
      isActive: document.getElementById("product-active").checked,
    };
    try {
      await api(id ? `/api/admin/products/${id}` : "/api/admin/products", {
        method: id ? "PUT" : "POST",
        body: JSON.stringify(product),
      });
      resetProductForm();
      await loadProducts();
      report("Produit enregistré.", "success");
    } catch (error) {
      report(error.message, "error");
    } finally {
      button.disabled = false;
    }
  });

  function resetProductForm() {
    productForm.reset();
    document.getElementById("product-id").value = "";
    document.getElementById("product-image").value = "/img/acceuil.png";
    document.getElementById("product-active").checked = true;
  }

  document.getElementById("product-reset").addEventListener("click", resetProductForm);
  document.getElementById("logout").addEventListener("click", async () => {
    try {
      await api("/api/staff/auth/logout", { method: "POST" });
    } catch (error) {
      report(error.message, "error");
    }
    sessionStorage.removeItem(tokenKey);
    currentUser = null;
    dashboard.hidden = true;
    document.getElementById("authentication").hidden = false;
    tokenInput.value = "";
    staffPasswordInput.value = "";
    document.getElementById("logout").hidden = true;
    report("Session fermée.");
  });

  const savedToken = sessionStorage.getItem(tokenKey);
  if (savedToken) {
    tokenInput.value = savedToken;
    currentUser = { roles: ["ADMIN"], permissions: ["*"] };
    openDashboard().catch((error) => report(error.message, "error"));
  } else {
    api("/api/staff/auth/me").then((result) => {
      currentUser = result.user;
      return openDashboard();
    }).catch((error) => {
      if (error.status !== 401) report(error.message, "error");
    });
  }
});
