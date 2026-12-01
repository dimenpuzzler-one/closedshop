-- Order items can only be inserted into an order whose full inventory
-- reservation is already reflected in the inventory row. This lets D1 batch()
-- roll back the order, all reservations, and all items atomically if a CHECK or
-- this trigger fails.
CREATE TRIGGER IF NOT EXISTS order_items_require_inventory_reservation
BEFORE INSERT ON order_items
FOR EACH ROW
WHEN NOT EXISTS (
  SELECT 1
  FROM inventory i
  WHERE i.product_id = NEW.product_id
    AND i.reserved_quantity >= (
      SELECT COALESCE(SUM(oi.quantity), 0) + NEW.quantity
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      WHERE oi.product_id = NEW.product_id
        AND o.status = 'payment_pending'
    )
)
BEGIN
  SELECT RAISE(ABORT, 'order item inventory reservation missing');
END;

-- Expiring/cancelling an unpaid order and freeing its reservations happen in
-- one D1 statement transaction, so a Worker interruption cannot strand stock.
CREATE TRIGGER IF NOT EXISTS orders_release_inventory_on_pending_cancel
AFTER UPDATE OF status ON orders
FOR EACH ROW
WHEN OLD.status = 'payment_pending' AND NEW.status = 'cancelled'
BEGIN
  UPDATE inventory
  SET reserved_quantity = MAX(0, reserved_quantity - (
        SELECT COALESCE(SUM(oi.quantity), 0)
        FROM order_items oi
        WHERE oi.order_id = OLD.id AND oi.product_id = inventory.product_id
      )),
      updated_at = COALESCE(NEW.cancelled_at, NEW.updated_at)
  WHERE product_id IN (SELECT product_id FROM order_items WHERE order_id = OLD.id);
END;

CREATE INDEX IF NOT EXISTS orders_payment_pending_created_jd_idx
  ON orders (julianday(created_at))
  WHERE status = 'payment_pending';

CREATE TRIGGER IF NOT EXISTS payments_require_pending_order_on_paid
BEFORE UPDATE OF status ON payments
FOR EACH ROW
WHEN OLD.status = 'pending'
  AND NEW.status = 'paid'
  AND NOT EXISTS (
    SELECT 1 FROM orders WHERE id = OLD.order_id AND status = 'payment_pending'
  )
BEGIN
  SELECT RAISE(ABORT, 'payment order is no longer pending');
END;

CREATE TRIGGER IF NOT EXISTS promotion_redemptions_enforce_limits
BEFORE INSERT ON promotion_redemptions
FOR EACH ROW
WHEN NOT EXISTS (
  SELECT 1
  FROM promotion_codes pc
  WHERE pc.id = NEW.promotion_code_id
    AND pc.status = 'active'
    AND (pc.starts_at IS NULL OR julianday(pc.starts_at) <= julianday('now'))
    AND (pc.expires_at IS NULL OR julianday(pc.expires_at) >= julianday('now'))
    AND (pc.total_usage_limit IS NULL OR pc.usage_count < pc.total_usage_limit)
    AND (
      pc.per_member_usage_limit IS NULL
      OR (
        SELECT COUNT(*) FROM promotion_redemptions pr
        WHERE pr.promotion_code_id = NEW.promotion_code_id
          AND pr.user_id = NEW.user_id
      ) < pc.per_member_usage_limit
    )
)
BEGIN
  SELECT RAISE(ABORT, 'promotion redemption limit reached');
END;
