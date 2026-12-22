-- Phase 2: media library, draft application lifecycle, upload reservations.
-- Additive only: no existing column is altered or dropped, no existing row is deleted.

-- CreateEnum
CREATE TYPE "MediaStatus" AS ENUM ('ACTIVE', 'PENDING_DELETE', 'DELETED');

-- CreateTable
CREATE TABLE "MediaAsset" (
    "id" TEXT NOT NULL,
    "bucket" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "url" TEXT,
    "filename" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "alt" TEXT,
    "shopId" TEXT,
    "shopApplicationId" TEXT,
    "uploadedBy" TEXT,
    "role" TEXT,
    "status" "MediaStatus" NOT NULL DEFAULT 'ACTIVE',
    "statusReason" TEXT,
    "deleteAttempts" INTEGER NOT NULL DEFAULT 0,
    "lastDeleteError" TEXT,
    "deletedAt" TIMESTAMP(3),
    "promotedFromId" TEXT,
    "promotedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UploadReservation" (
    "id" TEXT NOT NULL,
    "shopApplicationId" TEXT,
    "shopId" TEXT,
    "bytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UploadReservation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MediaAsset_bucket_path_key" ON "MediaAsset"("bucket", "path");
CREATE UNIQUE INDEX "MediaAsset_promotedFromId_key" ON "MediaAsset"("promotedFromId");
CREATE INDEX "MediaAsset_shopId_idx" ON "MediaAsset"("shopId");
CREATE INDEX "MediaAsset_shopApplicationId_idx" ON "MediaAsset"("shopApplicationId");
CREATE INDEX "MediaAsset_uploadedBy_idx" ON "MediaAsset"("uploadedBy");
CREATE INDEX "MediaAsset_status_idx" ON "MediaAsset"("status");
CREATE INDEX "UploadReservation_shopApplicationId_idx" ON "UploadReservation"("shopApplicationId");
CREATE INDEX "UploadReservation_shopId_idx" ON "UploadReservation"("shopId");
CREATE INDEX "UploadReservation_expiresAt_idx" ON "UploadReservation"("expiresAt");

-- AddForeignKey
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_shopApplicationId_fkey" FOREIGN KEY ("shopApplicationId") REFERENCES "ShopApplication"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MediaAsset" ADD CONSTRAINT "MediaAsset_uploadedBy_fkey" FOREIGN KEY ("uploadedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ShopApplication draft lifecycle. Both legacy creation paths (/api/vendor/signup and
-- /api/vendor-applications) submit immediately, so every pre-Phase-2 row is a submitted
-- application: backfill submittedAt from createdAt so no existing application disappears
-- from the admin approval queue. Only NULLs are filled; a genuinely incomplete draft
-- (submittedAt stays NULL) remains hidden until it is finalized.
ALTER TABLE "ShopApplication" ADD COLUMN "submittedAt" TIMESTAMP(3);
ALTER TABLE "ShopApplication" ADD COLUMN "uploadTicketHash" TEXT;
ALTER TABLE "ShopApplication" ADD COLUMN "uploadTicketExpiresAt" TIMESTAMP(3);
UPDATE "ShopApplication" SET "submittedAt" = "createdAt" WHERE "submittedAt" IS NULL;
