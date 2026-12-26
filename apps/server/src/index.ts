import { createApp } from './app.js';
import { config } from './config.js';
import { backupOnLaunch } from './services/backup.js';
import { refreshOnLaunch } from './services/refresh.js';

createApp().listen(config.port, config.host, () => {
  console.log(`Tulu's Theater API on http://${config.host}:${config.port}`);
  // Back up first, so a refresh or anything after it starts from a saved copy.
  backupOnLaunch()
    .catch((e: unknown) => console.error('Automatic backup failed:', e instanceof Error ? e.message : e))
    .finally(() => refreshOnLaunch());
});
