const DEFAULT_ADMIN_EMAIL = "essongapea.a.b@gmail.com";
const DEFAULT_ADMIN_WHATSAPP_NUMBER = "+79303348996";

function getAdminEmail() {
  return process.env.ADMIN_EMAIL?.trim() || DEFAULT_ADMIN_EMAIL;
}

function getAdminWhatsAppNumber() {
  return process.env.ADMIN_WHATSAPP_NUMBER?.trim() || DEFAULT_ADMIN_WHATSAPP_NUMBER;
}

function assertRuntimeConfiguration() {
  const secret = process.env.AUTH_HASH_SECRET;
  if (typeof secret !== "string" || Buffer.byteLength(secret) < 32 ||
      /^replace-with-/i.test(secret)) {
    throw new Error("AUTH_HASH_SECRET doit être défini et contenir au moins 32 caractères aléatoires.");
  }
}

module.exports = { assertRuntimeConfiguration, getAdminEmail, getAdminWhatsAppNumber };
