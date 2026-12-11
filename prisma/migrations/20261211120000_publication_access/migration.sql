CREATE TABLE "PublicationUse" (
    "key" TEXT NOT NULL PRIMARY KEY,
    "scope" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "usedAt" DATETIME NOT NULL,
    "allowed" BOOLEAN NOT NULL,
    "free" BOOLEAN NOT NULL,
    "retryAt" DATETIME
);
CREATE INDEX "PublicationUse_scope_subject_allowed_usedAt_idx"
ON "PublicationUse"("scope", "subject", "allowed", "usedAt");

CREATE TABLE "PublicationOrder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "telegramId" TEXT,
    "plan" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "paymentId" TEXT,
    "checkoutId" TEXT,
    "startsAt" DATETIME,
    "expiresAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "PublicationOrder_paymentId_key" ON "PublicationOrder"("paymentId");
CREATE INDEX "PublicationOrder_scope_userId_expiresAt_idx" ON "PublicationOrder"("scope", "userId", "expiresAt");
CREATE INDEX "PublicationOrder_scope_telegramId_expiresAt_idx" ON "PublicationOrder"("scope", "telegramId", "expiresAt");
