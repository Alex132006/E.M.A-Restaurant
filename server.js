require("dotenv").config();

const path = require("node:path");
const { createApp } = require("./backend/app");
const { createNotificationWorker } = require("./backend/notifications");
const { getDefaultProducts } = require("./backend/catalog");
const { createDatabasePool } = require("./backend/database/pool");
const { assertRuntimeConfiguration } = require("./backend/config/settings");

async function seedProducts(pool) {
  for (const product of getDefaultProducts()) {
    await pool.execute(
      `INSERT IGNORE INTO products (name, category, price, image_path)
       VALUES (?, ?, ?, ?)`,
      [product.name, product.category, product.price, product.imagePath],
    );
  }
}

async function start() {
  assertRuntimeConfiguration();
  const pool = createDatabasePool();

  await pool.query("SELECT 1");
  await seedProducts(pool);
  await pool.execute("DELETE FROM customer_sessions WHERE expires_at <= CURRENT_TIMESTAMP");
  await pool.execute("DELETE FROM sessions WHERE expires_at <= CURRENT_TIMESTAMP");
  await pool.execute(
    "DELETE FROM auth_login_attempts WHERE updated_at < DATE_SUB(CURRENT_TIMESTAMP, INTERVAL 1 DAY)",
  );
  await pool.execute(
    "DELETE FROM password_reset_tokens WHERE expires_at <= CURRENT_TIMESTAMP OR used_at IS NOT NULL",
  );

  const app = createApp({
    pool,
    adminToken: process.env.ADMIN_DASHBOARD_TOKEN,
    publicDirectory: path.join(__dirname),
  });
  const worker = createNotificationWorker(pool);
  worker.start();

  const server = app.listen(Number(process.env.PORT || 3000), () => {
    console.log(`E.M.A RESTAURANT écoute sur le port ${process.env.PORT || 3000}`);
  });

  const shutdown = async () => {
    worker.stop();
    server.close(async () => {
      await pool.end();
      process.exit(0);
    });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

start().catch((error) => {
  console.error("Impossible de démarrer le serveur :", error);
  process.exitCode = 1;
});
