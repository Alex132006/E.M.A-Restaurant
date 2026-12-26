document.addEventListener("DOMContentLoaded", async () => {
  const notice = document.createElement("p");
  notice.className = "catalog-status";
  notice.setAttribute("role", "status");
  notice.setAttribute("aria-live", "polite");
  document.querySelector(".collections-section")?.appendChild(notice);
  const promotionsSection = document.getElementById("Promotions");
  if (promotionsSection) promotionsSection.hidden = true;
  const promotionsLink = document.querySelector('a[href="#Promotions"]');
  if (promotionsLink) promotionsLink.hidden = true;

  function normalized(value) {
    const key = value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("fr").trim();
    return key === "salades" ? "salade" : key;
  }

  function formatPrice(price) {
    return `${new Intl.NumberFormat("fr-FR").format(price)} FCFA`;
  }

  function createProductCard(product) {
    const card = document.createElement("article");
    card.className = "menu-item";
    card.dataset.productId = product.id;

    const favorite = document.createElement("button");
    favorite.type = "button";
    favorite.className = "favorite-btn";
    favorite.title = "Ajouter aux favoris";
    favorite.setAttribute("aria-label", `Ajouter ${product.name} aux favoris`);
    const icon = document.createElement("i");
    icon.className = "far fa-heart";
    favorite.appendChild(icon);
    try {
      const favorites = JSON.parse(localStorage.getItem("emaFavorites")) || [];
      if (favorites.includes(product.name)) {
        favorite.classList.add("active");
        icon.classList.replace("far", "fas");
      }
    } catch (error) {
      console.error("Impossible de lire les favoris :", error);
    }

    const image = document.createElement("img");
    image.src = product.imagePath;
    image.alt = product.name;
    image.loading = "lazy";
    image.addEventListener("error", () => {
      image.src = "/img/acceuil.png";
      image.removeAttribute("onerror");
    }, { once: true });

    const priceRow = document.createElement("div");
    priceRow.className = "somme";
    const addButton = document.createElement("button");
    addButton.type = "button";
    addButton.className = "add-to-cart-btn";
    addButton.title = "Ajouter au panier";
    addButton.setAttribute("aria-label", `Ajouter ${product.name} au panier`);
    const cartIcon = document.createElement("i");
    cartIcon.className = "fas fa-cart-plus";
    addButton.appendChild(cartIcon);
    const price = document.createElement("p");
    price.className = "montant";
    price.textContent = formatPrice(Number(product.price));
    priceRow.append(addButton, price);

    const name = document.createElement("p");
    name.className = "item-title";
    name.textContent = product.name;
    card.append(favorite, image, priceRow, name);
    return card;
  }

  try {
    const response = await fetch("/api/products");
    const products = await response.json();
    if (!response.ok) throw new Error(products.message || "Impossible de charger le menu.");
    if (!Array.isArray(products)) throw new Error("Le catalogue reçu est invalide.");

    const groups = new Map();
    products.forEach((product) => {
      if (!product || typeof product.name !== "string" || typeof product.category !== "string" ||
          !Number.isFinite(Number(product.price)) || Number(product.price) <= 0) {
        return;
      }
      const category = product.category.trim() || "Menu";
      if (!groups.has(category)) groups.set(category, []);
      groups.get(category).push(product);
    });

    const existing = new Map();
    document.querySelectorAll(".menu-category").forEach((category) => {
      const title = category.querySelector(".category-title, .category-promo")?.textContent || "";
      const key = normalized(title);
      if (key) existing.set(key, category);
    });
    const usedCategories = new Set();

    groups.forEach((items, categoryName) => {
      const key = normalized(categoryName);
      let category = existing.get(key);
      if (!category && key === "promotions") {
        category = document.querySelector("#Promotions .menu-category");
      }
      if (!category) {
        const section = document.createElement("section");
        section.className = "catalog-category";
        const wrapper = document.createElement("div");
        wrapper.className = "conainer";
        category = document.createElement("div");
        category.className = "menu-category";
        const title = document.createElement("h3");
        title.className = "category-title";
        title.textContent = categoryName;
        category.appendChild(title);
        const grid = document.createElement("div");
        grid.className = "menu-grid";
        category.appendChild(grid);
        wrapper.appendChild(category);
        section.appendChild(wrapper);
        const promotions = document.getElementById("Promotions");
        promotions?.parentNode.insertBefore(section, promotions);
      }

      const grid = category.querySelector(".menu-grid");
      if (!grid) return;
      grid.replaceChildren(...items.map(createProductCard));
      const section = category.closest("section");
      if (section) section.hidden = false;
      else category.hidden = false;
      usedCategories.add(category);
    });

    document.querySelectorAll(".menu-category").forEach((category) => {
      if (usedCategories.has(category)) return;
      const section = category.closest("section");
      if (section) section.hidden = true;
      else category.hidden = true;
    });
    if (promotionsLink) {
      promotionsLink.hidden = ![...usedCategories].some((category) =>
        category.closest("section")?.id === "Promotions");
    }
    notice.textContent = `${products.length} plat(s) au menu.`;
    notice.classList.remove("error");
  } catch (error) {
    console.error("Échec du chargement du catalogue :", error);
    notice.textContent = "Le menu n'a pas pu être actualisé. Les commandes peuvent être refusées si les prix affichés ont changé.";
    notice.classList.add("error");
  }
});
