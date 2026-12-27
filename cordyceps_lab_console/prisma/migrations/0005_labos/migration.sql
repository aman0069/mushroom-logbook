-- Additive only. Never rebuild tables that own cascaded records.
ALTER TABLE "Batch" ADD COLUMN "rack" TEXT;
ALTER TABLE "Batch" ADD COLUMN "shelf" TEXT;
ALTER TABLE "Batch" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "ActivityLog" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "ActivityLog" ADD COLUMN "deletedAt" DATETIME;
ALTER TABLE "ActivityLog" ADD COLUMN "deletionReason" TEXT;
-- SQLite requires a constant default when adding a non-null column.
-- Prisma's @updatedAt supplies the clock for all subsequent writes.
ALTER TABLE "ActivityLog" ADD COLUMN "updatedAt" DATETIME NOT NULL DEFAULT 0;
UPDATE "ActivityLog" SET "updatedAt" = "timestamp";

-- AlterTable
ALTER TABLE "Jar" ADD COLUMN "deletedAt" DATETIME;
ALTER TABLE "Jar" ADD COLUMN "retiredBy" TEXT;

-- AlterTable
ALTER TABLE "ActivityPhoto" ADD COLUMN "data" BLOB;

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "activityId" TEXT,
    "batchId" TEXT,
    "action" TEXT NOT NULL,
    "operator" TEXT,
    "reason" TEXT,
    "beforeJson" TEXT,
    "afterJson" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AuditEvent_activityId_fkey" FOREIGN KEY ("activityId") REFERENCES "ActivityLog" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "AuditEvent_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "Batch" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "KeyValue" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "value" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

CREATE INDEX "Batch_status_dateCreated_id_idx" ON "Batch"("status", "dateCreated", "id");
CREATE INDEX "Batch_dateCreated_id_idx" ON "Batch"("dateCreated", "id");
CREATE INDEX "Batch_currentLocation_idx" ON "Batch"("currentLocation");
CREATE INDEX "ActivityLog_batchId_deletedAt_activityDateTime_id_idx" ON "ActivityLog"("batchId", "deletedAt", "activityDateTime", "id");
CREATE INDEX "ActivityLog_jarId_deletedAt_idx" ON "ActivityLog"("jarId", "deletedAt");
CREATE INDEX "ActivityLog_deletedAt_activityDateTime_id_idx" ON "ActivityLog"("deletedAt", "activityDateTime", "id");
CREATE INDEX "ActivityLog_deletedAt_operator_idx" ON "ActivityLog"("deletedAt", "operator");
CREATE INDEX "ActivityLog_deletedAt_processType_activityDateTime_idx" ON "ActivityLog"("deletedAt", "processType", "activityDateTime");
CREATE INDEX "ActivityLog_updatedAt_id_idx" ON "ActivityLog"("updatedAt", "id");
CREATE INDEX "AuditEvent_activityId_createdAt_idx" ON "AuditEvent"("activityId", "createdAt");

CREATE INDEX "AuditEvent_batchId_createdAt_idx" ON "AuditEvent"("batchId", "createdAt");

CREATE INDEX "Jar_autoclaveRunId_deletedAt_idx" ON "Jar"("autoclaveRunId", "deletedAt");

CREATE INDEX "ActivityPhoto_activityId_idx" ON "ActivityPhoto"("activityId");

CREATE INDEX "ActivityPhoto_batchId_idx" ON "ActivityPhoto"("batchId");

CREATE INDEX "SensorSnapshot_activityId_idx" ON "SensorSnapshot"("activityId");

CREATE INDEX "SensorSnapshot_batchId_capturedAt_idx" ON "SensorSnapshot"("batchId", "capturedAt");

CREATE INDEX "SensorSnapshot_capturedAt_idx" ON "SensorSnapshot"("capturedAt");
