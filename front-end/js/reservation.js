document.addEventListener("DOMContentLoaded", function () {

    const form = document.getElementById("reservation-form");

    if (!form) return;

    const menuToggle = document.getElementById("menu-toggle");
    const navbar = document.getElementById("navbar");
    if (menuToggle && navbar) {
        const closeMenu = () => {
            navbar.classList.remove("active");
            menuToggle.setAttribute("aria-expanded", "false");
            menuToggle.setAttribute("aria-label", "Ouvrir le menu");
            menuToggle.querySelector("i")?.classList.replace("fa-xmark", "fa-bars");
        };

        menuToggle.setAttribute("aria-expanded", "false");
        menuToggle.addEventListener("click", () => {
            const isOpen = navbar.classList.toggle("active");
            menuToggle.setAttribute("aria-expanded", String(isOpen));
            menuToggle.setAttribute("aria-label", isOpen ? "Fermer le menu" : "Ouvrir le menu");
            menuToggle.querySelector("i")?.classList.toggle("fa-bars", !isOpen);
            menuToggle.querySelector("i")?.classList.toggle("fa-xmark", isOpen);
        });
        navbar.querySelectorAll("a").forEach((link) => link.addEventListener("click", closeMenu));
        document.addEventListener("keydown", (event) => {
            if (event.key === "Escape") closeMenu();
        });
        document.addEventListener("click", (event) => {
            if (!menuToggle.contains(event.target) && !navbar.contains(event.target)) closeMenu();
        });
    }

    const dateInput = document.getElementById("date");
    const heureInput = document.getElementById("heure");
    const personnesInput = document.getElementById("personnes");
    const nomInput = document.getElementById("nom");
    const telephoneInput = document.getElementById("telephone");
    const conditionsInput = document.getElementById("conditions");

    // Empêcher de sélectionner une date passée
    const aujourdHui = new Date();
    const annee = aujourdHui.getFullYear();
    const mois = String(aujourdHui.getMonth() + 1).padStart(2, "0");
    const jour = String(aujourdHui.getDate()).padStart(2, "0");

    dateInput.min = `${annee}-${mois}-${jour}`;

    fetch("/api/auth/me", { credentials: "same-origin" })
        .then((response) => response.ok ? response.json() : null)
        .then((result) => {
            if (!result?.user) return;
            if (!nomInput.value) nomInput.value = `${result.user.prenom} ${result.user.nom}`.trim();
            if (!telephoneInput.value) telephoneInput.value = result.user.telephone;
            const emailInput = document.getElementById("email");
            if (!emailInput.value) emailInput.value = result.user.email;
        })
        .catch((error) => console.error("Impossible de préremplir les coordonnées du compte :", error));

    // Gestion du formulaire
    form.addEventListener("submit", async function (event) {

        event.preventDefault();

        // Vérification des champs
        if (
            !dateInput.value ||
            !heureInput.value ||
            !personnesInput.value ||
            !nomInput.value.trim() ||
            !telephoneInput.value.trim()
        ) {
            alert("Veuillez remplir tous les champs obligatoires.");
            return;
        }

        // Vérification de la date
        const dateChoisie = new Date(dateInput.value + "T00:00:00");
        const dateActuelle = new Date();
        dateActuelle.setHours(0, 0, 0, 0);

        if (dateChoisie < dateActuelle) {
            alert("Veuillez choisir une date valide.");
            return;
        }

        // Vérification du nombre de personnes
        const nombrePersonnes = Number(personnesInput.value);

        if (!Number.isInteger(nombrePersonnes) || nombrePersonnes < 1) {
            alert("Veuillez indiquer un nombre de personnes valide.");
            return;
        }

        // Vérification du téléphone
        const telephone = telephoneInput.value.trim();

        if (!/^[0-9+\s().-]{8,20}$/.test(telephone)) {
            alert("Veuillez saisir un numéro de téléphone valide.");
            return;
        }

        // Vérification des conditions
        if (!conditionsInput.checked) {
            alert("Veuillez accepter les conditions de réservation.");
            return;
        }

        const nom = nomInput.value.trim();
        const button = form.querySelector('button[type="submit"]');
        let idempotencyKey = sessionStorage.getItem("emaReservationRequestKey");
        if (!idempotencyKey) {
            idempotencyKey = crypto.randomUUID();
            sessionStorage.setItem("emaReservationRequestKey", idempotencyKey);
        }
        button.disabled = true;
        button.textContent = "Enregistrement en cours...";

        try {
            const response = await fetch("/api/reservations", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Idempotency-Key": idempotencyKey
                },
                body: JSON.stringify({
                    date: dateInput.value,
                    heure: heureInput.value,
                    personnes: personnesInput.value,
                    occasion: document.getElementById("occasion").value,
                    message: document.getElementById("message").value.trim(),
                    client: {
                        nom,
                        telephone,
                        email: document.getElementById("email").value.trim()
                    }
                })
            });
            const result = await response.json();
            if (!response.ok) {
                throw new Error(result.message || "Impossible d'enregistrer la réservation.");
            }

            alert(
                `Merci ${nom} ! Votre demande de réservation ${result.reference} a été enregistrée. ` +
                "Notre équipe E.M.A devra confirmer votre réservation."
            );
            sessionStorage.removeItem("emaReservationRequestKey");
            form.reset();
            dateInput.min = `${annee}-${mois}-${jour}`;
        } catch (error) {
            console.error("Erreur d'enregistrement de la réservation :", error);
            alert(error.message || "Impossible de contacter le serveur. Réessayez.");
        } finally {
            button.disabled = false;
            button.innerHTML = 'Confirmer ma demande <i class="fa-solid fa-arrow-right"></i>';
        }
    });

});