-- PasswordResetToken & EmailVerificationToken (struktur identik) digabung menjadi UserToken + purpose.
-- Token yang masih berlaku ikut dipindahkan, jadi tautan yang sudah terkirim tetap bisa dipakai.
CREATE TYPE "TokenPurpose" AS ENUM ('PASSWORD_RESET', 'EMAIL_VERIFICATION');

CREATE TABLE "UserToken" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "purpose" "TokenPurpose" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserToken_pkey" PRIMARY KEY ("id")
);

INSERT INTO "UserToken" ("id", "userId", "purpose", "tokenHash", "expiresAt", "usedAt", "createdAt")
SELECT "id", "userId", 'PASSWORD_RESET', "tokenHash", "expiresAt", "usedAt", "createdAt" FROM "PasswordResetToken";
INSERT INTO "UserToken" ("id", "userId", "purpose", "tokenHash", "expiresAt", "usedAt", "createdAt")
SELECT "id", "userId", 'EMAIL_VERIFICATION', "tokenHash", "expiresAt", "usedAt", "createdAt" FROM "EmailVerificationToken";

CREATE UNIQUE INDEX "UserToken_tokenHash_key" ON "UserToken"("tokenHash");
CREATE INDEX "UserToken_userId_purpose_idx" ON "UserToken"("userId", "purpose");
ALTER TABLE "UserToken" ADD CONSTRAINT "UserToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DROP TABLE "PasswordResetToken";
DROP TABLE "EmailVerificationToken";
