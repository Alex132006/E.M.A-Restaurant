USE ema_restaurant;

ALTER TABLE orders
  ADD COLUMN customer_id BIGINT UNSIGNED NULL,
  ADD KEY ix_orders_customer_created (customer_id, created_at),
  ADD CONSTRAINT fk_orders_customer
    FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE SET NULL;

ALTER TABLE reservations
  ADD COLUMN customer_id BIGINT UNSIGNED NULL,
  ADD KEY ix_reservations_customer_created (customer_id, created_at),
  ADD CONSTRAINT fk_reservations_customer
    FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE SET NULL;
