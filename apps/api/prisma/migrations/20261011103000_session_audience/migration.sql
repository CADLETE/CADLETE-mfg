-- Sessions are now bound to one app: the client app, the staff console or the
-- admin console. Sessions created before this change carry no such binding,
-- so they are ended here and everyone signs in again.
DELETE FROM "Session";

-- CreateEnum
CREATE TYPE "SessionAudience" AS ENUM ('CLIENT', 'STAFF', 'ADMIN');

-- AlterTable
ALTER TABLE "Session" ADD COLUMN "audience" "SessionAudience" NOT NULL;
