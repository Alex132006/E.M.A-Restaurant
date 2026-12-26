const test = require("node:test");
const assert = require("node:assert/strict");
const { validateOrder, validateReservation } = require("../backend/app");
const { isValidEmail, normalizePhone } = require("../backend/notifications");

const validOrder = {
  client: {
    nom: "Client Test",
    telephone: "+242 06 123 45 67",
    email: "client@example.com",
    reception: "livraison",
    paiement: "especes",
    quartier: "Talangaï",
    adresse: "Rue du test",
    commentaire: "",
  },
  produits: [{ name: "Pain perdu", price: 1200, quantity: 2 }],
};

test("commande validée calcule le total côté serveur et normalise le contenu", () => {
  const order = validateOrder(validOrder);
  assert.equal(order.sousTotal, 2400);
  assert.equal(order.totalProvisoire, 2400);
  assert.equal(order.produits.length, 1);
  assert.equal(order.client.telephone, "+242 06 123 45 67");
});

test("commande invalide rejetée pour un téléphone ou un montant incorrect", () => {
  assert.throws(() => validateOrder({
    ...validOrder,
    client: { ...validOrder.client, telephone: "numéro invalide" },
  }), /téléphone client invalide/);
  assert.throws(() => validateOrder({
    ...validOrder,
    produits: [{ name: "Pain perdu", price: -10, quantity: 1 }],
  }), /Prix invalide/);
});

test("le prix actuel du catalogue serveur remplace le prix obsolète du navigateur", () => {
  const currentPrice = 1450;
  const order = validateOrder({
    ...validOrder,
    produits: [{ name: "Pain perdu", price: currentPrice, quantity: 1 }],
  }, (name) => name === "Pain perdu" ? currentPrice : undefined);
  assert.equal(order.totalProvisoire, currentPrice);
  assert.throws(() => validateOrder({
    ...validOrder,
    produits: [{ name: "Pain perdu", price: 1200, quantity: 1 }],
  }, () => currentPrice), /prix.*a changé/i);
});

test("promotion sans prix FCFA confirmé non commandable", () => {
  assert.throws(() => validateOrder({
    ...validOrder,
    produits: [{ name: "Tour de la Liberté", price: 780, quantity: 1 }],
  }), /n'est pas disponible/);
});

test("réservation rejette les dates impossibles et les e-mails invalides", () => {
  const reservation = {
    date: "2035-01-10",
    heure: "19:00",
    personnes: "2",
    client: { nom: "Client Test", telephone: "+242 06 123 45 67", email: "client@example.com" },
  };
  assert.equal(validateReservation(reservation).personnes, "2");
  assert.throws(() => validateReservation({ ...reservation, date: "2027-02-31" }), /Date de réservation invalide/);
  assert.throws(() => validateReservation({
    ...reservation,
    client: { ...reservation.client, email: "pas-une-adresse" },
  }), /Adresse e-mail client invalide/);
});

test("validation des destinataires accepte les formats E.164 et e-mail standard", () => {
  assert.equal(normalizePhone("+7 930 334-89-96"), "79303348996");
  assert.equal(normalizePhone("06 123 45 67"), "242061234567");
  assert.equal(normalizePhone("123"), null);
  assert.equal(isValidEmail("essongapea.b.a@gmail.com"), true);
  assert.equal(isValidEmail("adresse invalide"), false);
});
