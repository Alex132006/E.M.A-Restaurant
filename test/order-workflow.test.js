const test = require("node:test");
const assert = require("node:assert/strict");
const { getKitchenNextStatus } = require("../backend/services/order-workflow");

test("kitchen can advance only confirmed orders through preparation to ready", () => {
  assert.equal(getKitchenNextStatus("Confirmée"), "En préparation");
  assert.equal(getKitchenNextStatus("En préparation"), "Prête");
  assert.equal(getKitchenNextStatus("Prête"), null);
  assert.equal(getKitchenNextStatus("En attente de confirmation"), null);
  assert.equal(getKitchenNextStatus("Annulée"), null);
});
