// Source unique des transitions : l'administration et la cuisine partagent les mêmes règles.
const ORDER_STATUS_TRANSITIONS = Object.freeze({
  "En attente de confirmation": ["Confirmée"],
  "Confirmée": ["En préparation"],
  "En préparation": ["Prête"],
  "Prête": ["En cours de livraison", "Terminée"],
  "En cours de livraison": ["Terminée"],
});

const KITCHEN_STATUSES = new Set(["Confirmée", "En préparation"]);

function getKitchenNextStatus(status) {
  // La cuisine peut commencer ou terminer la préparation, mais pas confirmer ni livrer.
  return KITCHEN_STATUSES.has(status) ? ORDER_STATUS_TRANSITIONS[status][0] : null;
}

module.exports = { getKitchenNextStatus, ORDER_STATUS_TRANSITIONS };
