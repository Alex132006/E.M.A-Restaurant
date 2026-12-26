const prices = new Map([
  ["pain, beurre et confiture", 1500],
  ["pain + omelette + cafe", 2000],
  ["sandwich omelette", 3000],
  ["sandwich poulet", 1000],
  ["sandwich saucisson-fromage", 1500],
  ["club sandwich", 1000],
  ["sandwich de gaufres salées", 1200],
  ["bouillie de mais", 1000],
  ["crêpes (2 pièces)", 1500],
  ["crêpes 2 pièces", 1500],
  ["gaufre", 1200],
  ["pain perdu", 1200],
  ["salade verte", 1000],
  ["salade de tomates", 1000],
  ["salade de concombre", 1000],
  ["salade de poulet et d'avocat", 1200],
  ["salade de chou avec carotte", 1000],
  ["salade avocat-tomate", 1000],
  ["salade composée", 1200],
  ["salade au poulet", 1200],
  ["salade césar", 1200],
  ["salade d’œufs à l’avocat", 1200],
  ["bœuf saute", 1200],
  ["poulet saute", 1200],
  ["cheve saute", 1200],
  ["queue de bœuf saute", 1200],
  ["ragout de bœuf", 1200],
  ["ragout de poulet", 1200],
  ["ragout de cheve", 1200],
  ["ragout de queu de boeuf", 1200],
  ["riz saka-saka", 1200],
  ["riz poulet", 1200],
  ["riz cheve", 1200],
  ["riz queu de boeuf", 1200],
]);

const promotionPricesFcfa = new Map([
  // Remplacer null par le prix validé en FCFA avant d'activer cette promotion.
  ["tour de la liberté", null],
]);

const categoryByName = new Map();
const imageByName = new Map();

function addProducts(category, products) {
  for (const [name, image] of products) {
    const key = name.toLocaleLowerCase("fr");
    categoryByName.set(key, category);
    imageByName.set(key, image);
  }
}

addProducts("Petit-déjeuner", [
  ["Pain, beurre et confiture", "/img/Pain, beurre et confiture.jpg"],
  ["Pain + omelette + Cafe", "/img/Pain + omelette + Cafe.jpg"],
  ["sandwich omelette", "/img/sandwich omelette.jpg"],
  ["sandwich poulet", "/img/sandwich poulet.jpg"],
  ["sandwich saucisson-fromage", "/img/Sandwich saucisson-fromage.jpg"],
  ["Club Sandwich", "/img/Club Sandwich.jpg"],
  ["Sandwich de gaufres salées", "/img/sandwich de gaufres salées.jpg"],
  ["Bouillie de mais", "/img/Bouillie de mais.jpg"],
  ["Crêpes (2 pièces)", "/img/Crêpes (2 pièces).jpg"],
  ["Crêpes 2 pièces", "/img/Crêpes 2 pièces.jpg"],
  ["Gaufre", "/img/Gaufre.jpg"],
  ["Pain perdu", "/img/Pain perdu.jpg"],
]);

addProducts("Salades", [
  ["Salade verte", "/img/Salade verte.jpg"],
  ["Salade de tomates", "/img/Salade de tomates.jpg"],
  ["Salade de concombre", "/img/Salade de concombre.jpg"],
  ["Salade de poulet et d'avocat", "/img/Salade de poulet et d'avocat.jpg"],
  ["Salade de chou avec carotte", "/img/Salade de chou avec carotte.jpg"],
  ["Salade avocat-tomate", "/img/Salade avocat-tomate.jpg"],
  ["Salade composée", "/img/Salade composée.jpg"],
  ["Salade au poulet", "/img/Salade au poulet.jpg"],
  ["Salade César", "/img/Salade César.jpg"],
  ["Salade d’œufs à l’avocat", "/img/Salade d’œufs à l’avocat.jpg"],
]);

addProducts("Viande sautée", [
  ["bœuf saute", "/img/Boeuf sautee.jpg"],
  ["Poulet saute", "/img/poulet saute.jpg"],
  ["Cheve saute", "/img/cheve saute.jpg"],
  ["Queue de bœuf saute", "/img/Queue de bœuf saute.jpg"],
]);

addProducts("Bouillons", [
  ["Ragout de bœuf", "/img/ragout de boeuf.jpg"],
  ["Ragout de poulet", "/img/Ragout de poulet.jpg"],
  ["Ragout de cheve", "/img/Ragout de cheve.jpg"],
  ["Ragout de queu de boeuf", "/img/ragout de queu de boeuf.jpg"],
]);

addProducts("Déjeuner", [
  ["Riz saka-saka", "/img/Riz + saka-saka.jpg"],
  ["Riz poulet", "/img/Riz poulet.jpg"],
  ["Riz cheve", "/img/acceuil.png"],
  ["Riz queu de boeuf", "/img/acceuil.png"],
]);

function normalizeProductName(name) {
  return name.trim().toLocaleLowerCase("fr");
}

function getProductPrice(name) {
  const normalizedName = normalizeProductName(name);
  if (prices.has(normalizedName)) return prices.get(normalizedName);

  const promotionPrice = promotionPricesFcfa.get(normalizedName);
  return Number.isSafeInteger(promotionPrice) && promotionPrice > 0
    ? promotionPrice
    : undefined;
}

function getDefaultProducts() {
  return [...prices].map(([name, price]) => {
    const key = normalizeProductName(name);
    return {
      name,
      category: categoryByName.get(key) || "Menu",
      price,
      imagePath: imageByName.get(key) || "/img/acceuil.png",
    };
  });
}

module.exports = { getDefaultProducts, getProductPrice, normalizeProductName };
