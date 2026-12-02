-- DropIndex
DROP INDEX "Campaign_userId_idx";

-- AlterTable
ALTER TABLE "Campaign" ADD COLUMN     "brandVoice" TEXT,
ADD COLUMN     "favorite" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lang" TEXT NOT NULL DEFAULT 'fr',
ADD COLUMN     "objective" TEXT,
ADD COLUMN     "originalText" TEXT;

-- AlterTable
ALTER TABLE "Content" ADD COLUMN     "brandVoice" TEXT,
ADD COLUMN     "favorite" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lang" TEXT NOT NULL DEFAULT 'fr';

-- CreateIndex
CREATE INDEX "Campaign_userId_createdAt_idx" ON "Campaign"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "Content_userId_createdAt_idx" ON "Content"("userId", "createdAt");
