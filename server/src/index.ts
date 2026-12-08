import { config } from './config.ts';
import { openDb } from './db.ts';
import { buildApp } from './app.ts';
import { flushListNews, startReminders } from './push.ts';
import { startBackups } from './backup.ts';
import { startCalendarSync } from './gcal.ts';

const db = openDb(config.dataDir);
const app = await buildApp(db, { logger: true });

await app.listen({ port: config.port, host: config.host });
app.log.info(`Nighttime Ninja is cooking at ${config.publicUrl}`);
startReminders(db, (err) => app.log.warn({ err }, 'Sending reminders failed'));
startBackups(db, config.dataDir, (err) => app.log.warn({ err }, 'Nightly backup failed'));
startCalendarSync(db, (err) => app.log.warn({ err }, 'Google Calendar sync failed'));
if (config.forwardAuth?.trusted.includes('private')) {
  app.log.warn('FORWARD_AUTH_TRUSTED includes "private": any device on your network or Docker host can send the sign-in header and be anyone. Set it to your reverse proxy\'s address instead.');
} else if (config.forwardAuth && !process.env.FORWARD_AUTH_TRUSTED) {
  app.log.warn('Forward-auth only trusts requests from this machine. If your reverse proxy runs elsewhere (another container), set FORWARD_AUTH_TRUSTED to its address.');
}
if (!config.google) app.log.info('Google sign-in is off (set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to turn it on)');

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    await app.close();
    // Shopping-list news still waiting for the list to settle goes out now rather than being lost.
    await flushListNews();
    db.close();
    process.exit(0);
  });
}
