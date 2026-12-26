document.addEventListener("DOMContentLoaded", () => {
  const form = document.getElementById("contact-form");
  const status = document.getElementById("form-message");

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    status.textContent = "Envoi en cours…";
    status.className = "";
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;

    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Impossible d'envoyer le message.");
      status.textContent = result.message;
      status.className = "success";
      form.reset();
    } catch (error) {
      status.textContent = error.message || "Impossible de contacter le serveur.";
      status.className = "error";
    } finally {
      button.disabled = false;
    }
  });
});
