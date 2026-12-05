-- The quick Watched button used to offer specials (season 0), which left a pointer at S00E01.
-- Specials are no longer part of the current position.
UPDATE "Series" SET "currentSeason" = NULL, "currentEpisode" = NULL WHERE "currentSeason" = 0;
