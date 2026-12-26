-- CreateTable
CREATE TABLE "TriviaRating" (
    "tmdbId" INTEGER NOT NULL,
    "factId" TEXT NOT NULL,
    "rating" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,

    PRIMARY KEY ("tmdbId", "factId")
);
