ALTER TABLE "orders" ADD CONSTRAINT "orders_amounts_check"
  CHECK ("subtotalPaise" >= 0 AND "deliveryFeePaise" >= 0 AND "totalPaise" = "subtotalPaise" + "deliveryFeePaise");
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_valid_check"
  CHECK ("quantity" > 0 AND "unitPricePaise" >= 0);
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_check" CHECK ("amountPaise" > 0);