const { hashToken } = require("../accounts");
const { requireEmployeeSession, requirePermission } = require("../middleware/employee-auth");
const { writeAuditLog } = require("../services/audit-log");
const { getKitchenNextStatus } = require("../services/order-workflow");

function parseOrderPayload(value) {
  // Le pilote MySQL peut fournir une colonne JSON déjà décodée ou sous forme de texte.
  const payload = typeof value === "string" ? JSON.parse(value) : value;
  if (!payload || typeof payload !== "object" ||
      !Array.isArray(payload.produits) || !payload.client || typeof payload.client !== "object") {
    throw new Error("Le contenu de la commande est incomplet.");
  }
  return payload;
}

function registerKitchenRoutes(app, { pool }) {
  const requireStaff = requireEmployeeSession(pool);

  app.get(
    "/api/kitchen/orders",
    requireStaff,
    requirePermission("kitchen.orders.read"),
    async (req, res) => {
      try {
        // Les commandes actives passent avant les commandes prêtes pour rester visibles dans la limite de 100.
        const [rows] = await pool.execute(
          `SELECT reference, status, payload, created_at
           FROM orders
           WHERE status IN ('Confirmée', 'En préparation', 'Prête')
           ORDER BY CASE WHEN status = 'Prête' THEN 1 ELSE 0 END, created_at ASC
           LIMIT 100`,
        );
        // Ne renvoyer à la cuisine que les éléments nécessaires à la préparation, pas les coordonnées client.
        res.json(rows.map((row) => {
          const order = parseOrderPayload(row.payload);
          return {
            reference: row.reference,
            status: row.status,
            createdAt: row.created_at,
            items: order.produits.map((item) => ({
              name: item.name,
              quantity: item.quantity,
            })),
            instructions: order.client.commentaire || "",
            reception: order.client.reception,
          };
        }));
      } catch (error) {
        console.error("Échec de chargement de la file cuisine :", error);
        res.status(503).json({ message: "Impossible de charger les commandes cuisine." });
      }
    },
  );

  app.post(
    "/api/kitchen/orders/:reference/advance",
    requireStaff,
    requirePermission("kitchen.orders.update"),
    async (req, res) => {
      if (!/^[A-Za-z0-9_-]{1,40}$/.test(req.params.reference)) {
        return res.status(400).json({ message: "Référence de commande invalide." });
      }

      let connection;
      try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        // Le verrou empêche deux actions concurrentes de faire avancer la même commande deux fois.
        const [rows] = await connection.execute(
          "SELECT id, status, payload FROM orders WHERE reference = ? FOR UPDATE",
          [req.params.reference],
        );
        if (!rows.length) {
          await connection.rollback();
          return res.status(404).json({ message: "Commande introuvable." });
        }

        const nextStatus = getKitchenNextStatus(rows[0].status);
        if (!nextStatus) {
          await connection.rollback();
          return res.status(409).json({ message: "Cette commande n'attend aucune action de la cuisine." });
        }
        const order = parseOrderPayload(rows[0].payload);
        order.statut = nextStatus;
        await connection.execute(
          "UPDATE orders SET status = ?, payload = ? WHERE id = ?",
          [nextStatus, JSON.stringify(order), rows[0].id],
        );
        // Écrire l'historique dans la même transaction garantit qu'il accompagne le changement d'état.
        await writeAuditLog(connection, {
          actorUserId: req.staff.userId,
          actorType: "employee",
          action: "kitchen.order.status.updated",
          entityType: "order",
          entityId: req.params.reference,
          details: { previousStatus: rows[0].status, status: nextStatus },
          ipHash: hashToken(req.ip || ""),
        });
        await connection.commit();
        res.json({ reference: req.params.reference, status: nextStatus });
      } catch (error) {
        if (connection) await connection.rollback();
        console.error("Échec de mise à jour de l'état cuisine :", error);
        res.status(503).json({ message: "Impossible de mettre à jour la commande." });
      } finally {
        connection?.release();
      }
    },
  );
}

module.exports = { registerKitchenRoutes };
