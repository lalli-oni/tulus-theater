import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: { DATABASE_URL: 'file:../data/test.db', TMDB_API_KEY: 'test-key', BACKUP_DIR: 'test-backups', TRIVIA_DIR: 'data/test-trivia', CLAUDE_BIN: 'claude-not-installed-for-tests' },
    globalSetup: ['./src/test/global-setup.ts'],
    fileParallelism: false,
  },
});
