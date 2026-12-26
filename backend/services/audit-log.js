async function writeAuditLog(executor, {
  actorUserId = null,
  actorType = "system",
  action,
  entityType,
  entityId = null,
  details = {},
  ipHash = null,
}) {
  await executor.execute(
    `INSERT INTO audit_logs
       (actor_user_id, actor_type, action, entity_type, entity_id, details, ip_hash)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      actorUserId,
      actorType,
      action,
      entityType,
      entityId === null ? null : String(entityId),
      JSON.stringify(details),
      ipHash,
    ],
  );
}

module.exports = { writeAuditLog };
