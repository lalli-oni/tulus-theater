# Trivia

One file per movie: `<tmdbId>.json`. The app writes them when you press **Find trivia** on a movie, and you can edit or delete facts by hand.

- Facts are reworded from the movie's English Wikipedia article, which is licensed
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Each file names the article and revision it came from, and each fact links to its source.
  Treat the files in this folder as CC BY-SA 4.0 too: credit Wikipedia and share changes under the same license. The app code is not covered by this.
- Facts you write yourself use `"addedBy": "manual"` and `"sourceUrl": null`.
- Ratings (thumbs up, meh, thumbs down) are personal and live in the app's database, not here.
