CREATE TABLE IF NOT EXISTS users (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  email VARCHAR(254) NOT NULL,
  password_hash CHAR(128) NULL,
  password_salt CHAR(32) NULL,
  auth_provider ENUM('password', 'google') NOT NULL DEFAULT 'password',
  provider_subject VARCHAR(191) NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_email (email),
  UNIQUE KEY uq_users_provider_subject (auth_provider, provider_subject)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS employees (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id BIGINT UNSIGNED NOT NULL,
  employee_code VARCHAR(32) NULL,
  first_name VARCHAR(80) NOT NULL,
  last_name VARCHAR(80) NOT NULL,
  phone VARCHAR(30) NULL,
  status ENUM('active', 'disabled') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_employees_user_id (user_id),
  UNIQUE KEY uq_employees_code (employee_code),
  KEY ix_employees_status (status),
  CONSTRAINT fk_employees_user
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS roles (
  id SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(32) NOT NULL,
  name VARCHAR(80) NOT NULL,
  description VARCHAR(255) NOT NULL DEFAULT '',
  PRIMARY KEY (id),
  UNIQUE KEY uq_roles_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS permissions (
  id SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(80) NOT NULL,
  description VARCHAR(255) NOT NULL DEFAULT '',
  PRIMARY KEY (id),
  UNIQUE KEY uq_permissions_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id SMALLINT UNSIGNED NOT NULL,
  permission_id SMALLINT UNSIGNED NOT NULL,
  PRIMARY KEY (role_id, permission_id),
  CONSTRAINT fk_role_permissions_role
    FOREIGN KEY (role_id) REFERENCES roles (id) ON DELETE CASCADE,
  CONSTRAINT fk_role_permissions_permission
    FOREIGN KEY (permission_id) REFERENCES permissions (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS employee_roles (
  employee_id BIGINT UNSIGNED NOT NULL,
  role_id SMALLINT UNSIGNED NOT NULL,
  assigned_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (employee_id, role_id),
  KEY ix_employee_roles_role (role_id),
  CONSTRAINT fk_employee_roles_employee
    FOREIGN KEY (employee_id) REFERENCES employees (id) ON DELETE CASCADE,
  CONSTRAINT fk_employee_roles_role
    FOREIGN KEY (role_id) REFERENCES roles (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash CHAR(64) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TIMESTAMP NOT NULL,
  revoked_at TIMESTAMP NULL,
  PRIMARY KEY (token_hash),
  KEY ix_sessions_user_active (user_id, revoked_at, expires_at),
  KEY ix_sessions_expiry (expires_at),
  CONSTRAINT fk_sessions_user
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS auth_login_attempts (
  identifier_hash CHAR(64) NOT NULL,
  failed_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  window_started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  locked_until TIMESTAMP NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (identifier_hash),
  KEY ix_auth_login_attempts_locked_until (locked_until)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  actor_user_id BIGINT UNSIGNED NULL,
  actor_type ENUM('employee', 'legacy_admin', 'system') NOT NULL DEFAULT 'system',
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(64) NOT NULL,
  entity_id VARCHAR(80) NULL,
  details JSON NULL,
  ip_hash CHAR(64) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_audit_logs_actor_created (actor_user_id, created_at),
  KEY ix_audit_logs_entity (entity_type, entity_id, created_at),
  KEY ix_audit_logs_action_created (action, created_at),
  CONSTRAINT fk_audit_logs_user
    FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO roles (code, name, description) VALUES
  ('ADMIN', 'Administrateur', 'Accès complet à l’administration.'),
  ('MANAGER', 'Responsable', 'Gestion opérationnelle du restaurant.'),
  ('KITCHEN', 'Cuisine', 'Consultation et mise à jour des commandes cuisine.'),
  ('WAITER', 'Serveur', 'Suivi du service et des réservations.'),
  ('DELIVERY', 'Livreur', 'Suivi des livraisons assignées.'),
  ('CASHIER', 'Caissier', 'Consultation des commandes et gestion de caisse.'),
  ('STOCK_MANAGER', 'Gestionnaire de stock', 'Gestion des stocks et du catalogue.'),
  ('CLIENT', 'Client', 'Permissions prévues pour les comptes clients.');

INSERT IGNORE INTO permissions (code, description) VALUES
  ('orders.read', 'Consulter les commandes.'),
  ('orders.status.update', 'Mettre à jour le statut des commandes.'),
  ('reservations.read', 'Consulter les réservations.'),
  ('reservations.manage', 'Confirmer ou annuler les réservations.'),
  ('products.read', 'Consulter le catalogue produits.'),
  ('products.manage', 'Créer, modifier ou retirer des produits.'),
  ('contact.messages.read', 'Consulter les messages de contact.'),
  ('contact.messages.manage', 'Mettre à jour les messages de contact.'),
  ('notifications.read', 'Consulter les journaux de notifications.'),
  ('notifications.retry', 'Relancer les notifications en échec.'),
  ('employees.read', 'Consulter les comptes employés et les rôles.'),
  ('employees.manage', 'Créer et gérer les comptes employés.'),
  ('roles.manage', 'Configurer les permissions des rôles non administrateurs.'),
  ('reports.read', 'Consulter les rapports.'),
  ('tables.read', 'Consulter les tables.'),
  ('tables.manage', 'Gérer les tables.'),
  ('inventory.read', 'Consulter les stocks.'),
  ('inventory.manage', 'Gérer les stocks.'),
  ('kitchen.orders.read', 'Consulter les commandes de cuisine.'),
  ('kitchen.orders.update', 'Mettre à jour la préparation cuisine.'),
  ('service.orders.read', 'Consulter les commandes de service en salle.'),
  ('service.orders.update', 'Mettre à jour les commandes en salle.'),
  ('delivery.orders.read', 'Consulter les livraisons assignées.'),
  ('delivery.orders.update', 'Mettre à jour les livraisons assignées.'),
  ('payments.read', 'Consulter les paiements.'),
  ('payments.process', 'Traiter les paiements.'),
  ('cash.manage', 'Gérer la caisse.'),
  ('profile.read', 'Consulter le profil du compte.'),
  ('profile.manage', 'Gérer le profil du compte.'),
  ('orders.place', 'Créer une commande.');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permissions p WHERE r.code = 'ADMIN';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN (
  'orders.read', 'orders.status.update', 'reservations.read', 'reservations.manage',
  'products.read', 'products.manage', 'contact.messages.read', 'contact.messages.manage',
  'notifications.read', 'notifications.retry', 'employees.read', 'reports.read',
  'tables.read', 'tables.manage', 'inventory.read'
) WHERE r.code = 'MANAGER';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN (
  'kitchen.orders.read', 'kitchen.orders.update', 'products.read', 'inventory.read'
) WHERE r.code = 'KITCHEN';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN (
  'service.orders.read', 'service.orders.update', 'reservations.read', 'tables.read', 'tables.manage'
) WHERE r.code = 'WAITER';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN (
  'delivery.orders.read', 'delivery.orders.update'
) WHERE r.code = 'DELIVERY';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN (
  'orders.read', 'payments.read', 'payments.process', 'cash.manage'
) WHERE r.code = 'CASHIER';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN (
  'inventory.read', 'inventory.manage', 'products.read'
) WHERE r.code = 'STOCK_MANAGER';

INSERT IGNORE INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON p.code IN (
  'profile.read', 'profile.manage', 'orders.place', 'orders.read'
) WHERE r.code = 'CLIENT';
