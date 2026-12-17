-- CreateTable
CREATE TABLE "WelcomeEmail" (
    "logtoUserId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "postmarkMessageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WelcomeEmail_pkey" PRIMARY KEY ("logtoUserId")
);
