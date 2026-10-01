ALTER TABLE "menu_items" ADD CONSTRAINT "menu_items_price_check" CHECK ("pricePaise" > 0);
ALTER TABLE "restaurants" ADD CONSTRAINT "restaurants_geo_check"
  CHECK ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180);