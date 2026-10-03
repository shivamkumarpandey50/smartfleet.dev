-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "postgis";

-- AlterTable
ALTER TABLE "restaurants" ADD COLUMN     "location" geography(Point,4326);

-- CreateIndex
CREATE INDEX "restaurants_location_idx" ON "restaurants" USING GIST ("location");

-- backfill: existing rows get their PostGIS point
UPDATE "restaurants"
SET "location" = ST_SetSRID(ST_MakePoint("longitude", "latitude"), 4326)::geography
WHERE "location" IS NULL;