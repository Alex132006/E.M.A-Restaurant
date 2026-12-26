const crypto = require("node:crypto");
const { promisify } = require("node:util");
const { isValidEmail, normalizePhone } = require("./notifications");

const scrypt = promisify(crypto.scrypt);

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function validatePassword(value) {
  if (typeof value !== "string" || value.length < 8 || value.length > 128) {
    throw new Error("Le mot de passe doit contenir entre 8 et 128 caractères.");
  }
  if (!/[a-z]/i.test(value) || !/\d/.test(value)) {
    throw new Error("Le mot de passe doit contenir au moins une lettre et un chiffre.");
  }
}

function validateRegistration(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Informations de compte invalides.");
  }
  const nom = typeof data.nom === "string" ? data.nom.trim() : "";
  const prenom = typeof data.prenom === "string" ? data.prenom.trim() : "";
  const telephone = typeof data.telephone === "string" ? data.telephone.trim() : "";
  const email = normalizeEmail(data.email);
  if (!nom || nom.length > 80) throw new Error("Le nom est obligatoire et limité à 80 caractères.");
  if (!prenom || prenom.length > 80) throw new Error("Le prénom est obligatoire et limité à 80 caractères.");
  if (!normalizePhone(telephone)) throw new Error("Numéro de téléphone invalide.");
  if (!isValidEmail(email)) throw new Error("Adresse e-mail invalide.");
  validatePassword(data.password);
  return { nom, prenom, telephone, email, password: data.password };
}

function validateProfile(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("Informations de profil invalides.");
  }
  const nom = typeof data.nom === "string" ? data.nom.trim() : "";
  const prenom = typeof data.prenom === "string" ? data.prenom.trim() : "";
  const telephone = typeof data.telephone === "string" ? data.telephone.trim() : "";
  if (!nom || nom.length > 80) throw new Error("Le nom est obligatoire et limité à 80 caractères.");
  if (!prenom || prenom.length > 80) throw new Error("Le prénom est obligatoire et limité à 80 caractères.");
  if (!normalizePhone(telephone)) throw new Error("Numéro de téléphone invalide.");
  return { nom, prenom, telephone };
}

async function hashPassword(password, salt = crypto.randomBytes(16).toString("hex")) {
  validatePassword(password);
  const hash = await scrypt(password, salt, 64);
  return { salt, hash: hash.toString("hex") };
}

async function verifyPassword(password, salt, expectedHash) {
  if (typeof password !== "string" || !salt || !expectedHash) return false;
  const actual = await scrypt(password, salt, 64);
  const expected = Buffer.from(expectedHash, "hex");
  return expected.length === actual.length && crypto.timingSafeEqual(actual, expected);
}

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function publicUser(user) {
  return {
    id: user.id,
    nom: user.last_name,
    prenom: user.first_name,
    telephone: user.phone,
    email: user.email,
    dateCreation: user.created_at,
  };
}

module.exports = {
  hashPassword,
  hashToken,
  normalizeEmail,
  publicUser,
  validatePassword,
  validateProfile,
  validateRegistration,
  verifyPassword,
};
