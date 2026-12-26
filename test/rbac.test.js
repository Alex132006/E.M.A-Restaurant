const test = require("node:test");
const assert = require("node:assert/strict");
const { hasPermission, PERMISSION_CODES, ROLE_CODES, ROLE_PERMISSIONS } = require("../backend/config/roles");
const { requirePermission } = require("../backend/middleware/employee-auth");

test("defines the requested roles and an explicit, unique permission catalog", () => {
  assert.deepEqual(ROLE_CODES, [
    "ADMIN",
    "MANAGER",
    "KITCHEN",
    "WAITER",
    "DELIVERY",
    "CASHIER",
    "STOCK_MANAGER",
    "CLIENT",
  ]);
  assert.equal(new Set(PERMISSION_CODES).size, PERMISSION_CODES.length);
  assert.equal(PERMISSION_CODES.includes("*"), false);
});

test("administrator bypasses individual permissions while other roles require a grant", () => {
  assert.equal(hasPermission(["ADMIN"], [], "employees.manage"), true);
  assert.equal(hasPermission(["MANAGER"], ROLE_PERMISSIONS.MANAGER, "orders.read"), true);
  assert.equal(hasPermission(["MANAGER"], ROLE_PERMISSIONS.MANAGER, "employees.manage"), false);
  assert.equal(hasPermission(["KITCHEN"], ROLE_PERMISSIONS.KITCHEN, "kitchen.orders.read"), true);
  assert.equal(hasPermission(["KITCHEN"], ROLE_PERMISSIONS.KITCHEN, "kitchen.orders.update"), true);
  assert.equal(hasPermission(["KITCHEN"], ROLE_PERMISSIONS.KITCHEN, "orders.status.update"), false);
  assert.equal(hasPermission(["KITCHEN"], ROLE_PERMISSIONS.KITCHEN, "products.manage"), false);
  assert.equal(hasPermission(["WAITER"], ROLE_PERMISSIONS.WAITER, "orders.read"), false);
  assert.equal(hasPermission(["WAITER"], ROLE_PERMISSIONS.WAITER, "service.orders.read"), true);
  assert.equal(hasPermission([], [], "orders.read"), false);
});

test("permission middleware rejects unauthorized employees and permits explicit grants", () => {
  const middleware = requirePermission("orders.read");
  const response = {
    statusCode: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
  let proceeded = false;

  middleware({ staff: { roles: ["KITCHEN"], permissions: ["kitchen.orders.read"] } }, response, () => {
    proceeded = true;
  });
  assert.equal(response.statusCode, 403);
  assert.equal(proceeded, false);

  middleware({ staff: { roles: ["MANAGER"], permissions: ["orders.read"] } }, response, () => {
    proceeded = true;
  });
  assert.equal(proceeded, true);
});
