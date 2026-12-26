# Tulu's Theater

A local-first shared TV series and movie tracker. Runs only on your computer; the collection works offline, and TMDB is used for lookups and refreshes. See [PLAN.md](PLAN.md) for the design.

## Requirements
- Node.js 20+
- A free [TMDB API key](https://www.themoviedb.org/settings/api)

## Setup
```bash
npm install
cp .env.example .env      # then add TMDB_API_KEY
npm run db:migrate        # creates apps/server/data/theater.db
```

## Scripts
| Command | What it does |
|---|---|
| `npm run dev` | API on 127.0.0.1:3000 and web app on http://localhost:5173 |
| `npm run build` | Typechecks and builds the web app |
| `npm start` | Serves the built app and API on http://127.0.0.1:3000 |
| `npm test` | Runs all tests |
| `npm run typecheck` / `npm run lint` | Static checks |
| `npm run db:migrate` / `db:studio` | Apply migrations / browse the database |
| `npm run seed -- <folder>` | One-off import of the sheet (see below) |

## Structure
- `apps/web`: React + Vite + Tailwind v4 (theme from the Tulu design system; see `/design` in the running app)
- `apps/server`: Express + Prisma + SQLite
- `packages/shared`: types and zod schemas shared by both

The TMDB key lives only in `.env` on the server and is never sent to the browser.

## Walkthrough

1. **Set up** as above. Put your TMDB key (the v3 key or the read access token) in `.env` as `TMDB_API_KEY`, then run `npm run db:migrate` once.
2. **Run it.** `npm start` serves the built app on http://127.0.0.1:3000 (run `npm run build` first). `npm run dev` runs the API and the Vite dev server (http://localhost:5173) with live reload. The app only listens on this computer.
3. **Seed from the sheet (once).**
   - In Google Sheets, use File > Download > Comma-separated values (.csv) for each tab and save the files in `apps/server/data/seed/` (or any folder). Keep the tab name in the file name: the Series Log and Movies tabs have no Type column, so the importer uses the file name (`... - Series Log.csv`, `... - Movies.csv`) to tell series from movies. The Suggestions tab only repeats the others and is skipped.
   - `npm run seed -- --dry-run` matches every title on TMDB and writes the report without touching your library. Run `npm run seed` when it looks right (add `--added-by ALECHA` or `LALLI` to pick a default owner; the default is Unknown, which you can fill in from Settings).
   - The report is written to `apps/server/data/seed-report.md`. It lists titles to double check, titles with no Series/Movie type, and titles TMDB could not find. Add those in the app.
   - Not happy? `npm run seed -- --undo` removes exactly what the last seed added. A backup is also taken just before it writes.
   - Nothing is guessed silently: only exact or very close title matches are imported. Series marked Up to date or Completed get their finished seasons marked watched, so they do not show up as "new episodes".
4. **Everyday use.** Add titles with TMDB search, mark seasons or the next episode watched, and use Undo (Settings, Recent changes) if an automatic status change is wrong. The Dashboard shows what is new.
5. **Backups.** The app saves a copy of the database once a day on launch and keeps the newest 14. Settings has Back up now and Restore. Restoring first saves a copy of the current library, so a restore can be reversed too. Backups are plain SQLite files in `apps/server/data/backups/` (set `BACKUP_DIR` in `.env` to move them, for example into a synced folder). A backup from an older version of the app may need `npm run db:deploy` after restoring.

6. **Movie trivia (optional).** Open a movie and press Trivia, then Find trivia. The app fetches the movie's Wikipedia article and asks your local [Claude Code](https://code.claude.com) to pick fun facts from it. No API key is needed: install Claude Code and sign in once (run `claude`). It uses your Claude plan's limits, once per movie. Facts are saved in `data/trivia/<tmdbId>.json` (see that folder's README for the license) and rated with thumbs up, meh or thumbs down; spoilers stay hidden until you tap. Without Claude Code you still see saved trivia. On Windows, set `CLAUDE_BIN` in `.env` if the app cannot find `claude`.

## Not built yet

An in-app CSV import (issue #18) is deferred: the seed script covers the one-off import. Automatic watch sync is planned for v2 (issues #5, #9 to #13).
