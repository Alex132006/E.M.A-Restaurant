const menuToggle = document.getElementById("menu-toggle");
const navbar = document.getElementById("navbar");

menuToggle.setAttribute("aria-expanded", "false");

function closeMenu() {
    navbar.classList.remove("active");
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.setAttribute("aria-label", "Ouvrir le menu");
    const icon = menuToggle.querySelector("i");
    icon.classList.replace("fa-xmark", "fa-bars");
}

menuToggle.addEventListener("click", () => {
    const isOpen = navbar.classList.toggle("active");
    const icon = menuToggle.querySelector("i");
    menuToggle.setAttribute("aria-expanded", String(isOpen));
    menuToggle.setAttribute("aria-label", isOpen ? "Fermer le menu" : "Ouvrir le menu");

    if (isOpen) {
        icon.classList.replace("fa-bars", "fa-xmark");
    } else {
        icon.classList.replace("fa-xmark", "fa-bars");
    }
});

document.querySelectorAll(".navbar a").forEach(link => {
    link.addEventListener("click", closeMenu);
});

document.addEventListener("keydown", event => {
    if (event.key === "Escape") closeMenu();
});

document.addEventListener("click", event => {
    if (!menuToggle.contains(event.target) && !navbar.contains(event.target)) closeMenu();
});