const PERMISSION_CODES = Object.freeze([
  "orders.read",
  "orders.status.update",
  "reservations.read",
  "reservations.manage",
  "products.read",
  "products.manage",
  "contact.messages.read",
  "contact.messages.manage",
  "notifications.read",
  "notifications.retry",
  "employees.read",
  "employees.manage",
  "roles.manage",
  "reports.read",
  "tables.read",
  "tables.manage",
  "inventory.read",
  "inventory.manage",
  "kitchen.orders.read",
  "kitchen.orders.update",
  "service.orders.read",
  "service.orders.update",
  "delivery.orders.read",
  "delivery.orders.update",
  "payments.read",
  "payments.process",
  "cash.manage",
  "profile.read",
  "profile.manage",
  "orders.place",
]);

const ROLE_PERMISSIONS = Object.freeze({
  ADMIN: PERMISSION_CODES,
  MANAGER: [
    "orders.read",
    "orders.status.update",
    "reservations.read",
    "reservations.manage",
    "products.read",
    "products.manage",
    "contact.messages.read",
    "contact.messages.manage",
    "notifications.read",
    "notifications.retry",
    "employees.read",
    "reports.read",
    "tables.read",
    "tables.manage",
    "inventory.read",
  ],
  KITCHEN: ["kitchen.orders.read", "kitchen.orders.update", "products.read", "inventory.read"],
  WAITER: ["service.orders.read", "service.orders.update", "reservations.read", "tables.read", "tables.manage"],
  DELIVERY: ["delivery.orders.read", "delivery.orders.update"],
  CASHIER: ["orders.read", "payments.read", "payments.process", "cash.manage"],
  STOCK_MANAGER: ["inventory.read", "inventory.manage", "products.read"],
  CLIENT: ["profile.read", "profile.manage", "orders.place", "orders.read"],
});

const ROLE_CODES = Object.freeze(Object.keys(ROLE_PERMISSIONS));
function hasPermission(roles, permissions, requiredPermission) {
  return roles.includes("ADMIN") || permissions.includes("*") || permissions.includes(requiredPermission);
}

module.exports = { hasPermission, PERMISSION_CODES, ROLE_CODES, ROLE_PERMISSIONS };
