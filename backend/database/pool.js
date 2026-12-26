const mysql = require("mysql2/promise");

function createDatabasePool(environment = process.env) {
  const required = ["MYSQL_HOST", "MYSQL_USER", "MYSQL_PASSWORD", "MYSQL_DATABASE"];
  const missing = required.filter((key) => !environment[key]);
  if (missing.length) {
    throw new Error(`Configuration MySQL incomplète : ${missing.join(", ")}.`);
  }

  const port = Number(environment.MYSQL_PORT || 3306);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("MYSQL_PORT invalide.");
  }

  return mysql.createPool({
    host: environment.MYSQL_HOST,
    port,
    user: environment.MYSQL_USER,
    password: environment.MYSQL_PASSWORD,
    database: environment.MYSQL_DATABASE,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    timezone: "Z",
  });
}

module.exports = { createDatabasePool };
