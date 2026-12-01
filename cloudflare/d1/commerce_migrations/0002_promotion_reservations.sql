-- Reserve bounded promotion uses at order creation so concurrent pending
-- orders cannot all consume the same final coupon after payment succeeds.
CREATE TABLE IF NOT EXISTS promotion_reservations (
  id TEXT PRIMARY KEY,
  promotion_code_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  order_id TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS promotion_reservations_code_user_idx
  ON promotion_reservations (promotion_code_id, user_id);

CREATE TRIGGER IF NOT EXISTS promotion_reservations_enforce_limits
BEFORE INSERT ON promotion_reservations
FOR EACH ROW
WHEN NOT EXISTS (
  SELECT 1
  FROM promotion_codes pc
  JOIN orders o ON o.id = NEW.order_id
  WHERE pc.id = NEW.promotion_code_id
    AND pc.code = o.promotion_code
    AND o.status = 'payment_pending'
    AND pc.status = 'active'
    AND (pc.starts_at IS NULL OR julianday(pc.starts_at) <= julianday('now'))
    AND (pc.expires_at IS NULL OR julianday(pc.expires_at) >= julianday('now'))
    AND (pc.total_usage_limit IS NULL OR pc.usage_count + (
      SELECT COUNT(*) FROM promotion_reservations pr
      WHERE pr.promotion_code_id = pc.id
    ) < pc.total_usage_limit)
    AND (pc.per_member_usage_limit IS NULL OR (
      SELECT COUNT(*) FROM promotion_redemptions pr
      WHERE pr.promotion_code_id = pc.id AND pr.user_id = NEW.user_id
    ) + (
      SELECT COUNT(*) FROM promotion_reservations pr
      WHERE pr.promotion_code_id = pc.id AND pr.user_id = NEW.user_id
    ) < pc.per_member_usage_limit)
)
BEGIN
  SELECT RAISE(ABORT, 'promotion reservation limit reached');
END;

-- A paid discounted order must own a reservation. The AFTER trigger converts
-- that reservation into a redemption and advances usage_count in the same D1
-- batch as payment/order finalization.
CREATE TRIGGER IF NOT EXISTS orders_require_promotion_reservation_on_paid
BEFORE UPDATE OF status ON orders
FOR EACH ROW
WHEN OLD.status = 'payment_pending'
  AND NEW.status = 'paid'
  AND OLD.promotion_code IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM promotion_reservations WHERE order_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'promotion reservation missing');
END;

CREATE TRIGGER IF NOT EXISTS orders_finalize_promotion_reservation
AFTER UPDATE OF status ON orders
FOR EACH ROW
WHEN OLD.status = 'payment_pending'
  AND NEW.status = 'paid'
  AND EXISTS (SELECT 1 FROM promotion_reservations WHERE order_id = OLD.id)
BEGIN
  INSERT INTO promotion_redemptions (id, promotion_code_id, user_id, order_id, discount_amount, redeemed_at)
  SELECT pr.id, pr.promotion_code_id, pr.user_id, pr.order_id, NEW.discount_amount, NEW.paid_at
  FROM promotion_reservations pr
  WHERE pr.order_id = OLD.id;

  UPDATE promotion_codes
  SET usage_count = usage_count + 1
  WHERE id = (SELECT promotion_code_id FROM promotion_reservations WHERE order_id = OLD.id);

  DELETE FROM promotion_reservations WHERE order_id = OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS orders_release_promotion_reservation_on_cancel
AFTER UPDATE OF status ON orders
FOR EACH ROW
WHEN OLD.status = 'payment_pending' AND NEW.status = 'cancelled'
BEGIN
  DELETE FROM promotion_reservations WHERE order_id = OLD.id;
END;

-- Keep normal/imported redemption validation, while accepting an order's
-- previously validated reservation even if the campaign window closes before
-- the payment provider returns its callback.
DROP TRIGGER IF EXISTS promotion_redemptions_enforce_limits;
CREATE TRIGGER promotion_redemptions_enforce_limits
BEFORE INSERT ON promotion_redemptions
FOR EACH ROW
WHEN NOT EXISTS (
  SELECT 1 FROM promotion_reservations pr
  WHERE pr.order_id = NEW.order_id
    AND pr.promotion_code_id = NEW.promotion_code_id
    AND pr.user_id = NEW.user_id
)
AND NOT EXISTS (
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
