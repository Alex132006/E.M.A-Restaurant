document.addEventListener("DOMContentLoaded", async () => {
  const message = document.getElementById("confirmation-message");
  const summary = document.getElementById("order-summary");
  const reference = new URLSearchParams(window.location.search).get("reference");

  if (!reference) {
    message.textContent = "Aucune référence de commande n'a été fournie.";
    return;
  }

  try {
    const response = await fetch(`/api/orders/${encodeURIComponent(reference)}`);
    const order = await response.json();
    if (!response.ok) throw new Error(order.message || "Commande introuvable.");

    document.getElementById("order-reference").textContent = order.reference;
    document.getElementById("order-total").textContent =
      `${new Intl.NumberFormat("fr-FR").format(order.total)} FCFA`;
    document.getElementById("order-reception").textContent =
      order.reception === "livraison" ? "Livraison" : "Retrait au restaurant";
    document.getElementById("order-status").textContent = order.statut;

    const products = document.getElementById("order-products");
    order.produits.forEach((product) => {
      const item = document.createElement("li");
      item.textContent =
        `${product.name} — ${product.quantity} × ` +
        `${new Intl.NumberFormat("fr-FR").format(product.price)} FCFA`;
      products.appendChild(item);
    });

    summary.hidden = false;
    message.textContent = "Votre commande a bien été enregistrée. Une confirmation vous sera envoyée si une adresse e-mail a été renseignée.";
  } catch (error) {
    console.error("Erreur de chargement de la confirmation :", error);
    message.textContent = error.message || "Impossible de charger le récapitulatif de la commande.";
  }
});
