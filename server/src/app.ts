import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import compress from '@fastify/compress';
import type { DatabaseSync } from 'node:sqlite';
import { config } from './config.ts';
import { installAuth, registerAuthRoutes } from './auth.ts';
import { HttpError } from './util.ts';
import { installHardening } from './security.ts';
import { accountRoutes } from './accounts.ts';
import { updateRoutes, VERSION } from './updates.ts';
import { homeRoutes } from './routes/homes.ts';
import { inventoryRoutes } from './routes/inventory.ts';
import { recipeRoutes } from './routes/recipes.ts';
import { shoppingRoutes } from './routes/shopping.ts';
import { requestRoutes } from './routes/requests.ts';
import { mealPlanRoutes } from './routes/mealplan.ts';
import { feedRoutes } from './routes/feeds.ts';
import { dealRoutes } from './routes/deals.ts';
import { requireObjectBodies, schemaErrorFormatter } from './schemas.ts';
import { integrationRoutes } from './routes/integrations.ts';
import { kitchenOwlRoutes } from './routes/kitchenowl.ts';
import { mixologistRoutes } from './routes/mixologist.ts';
import { chefRoutes } from './routes/chef.ts';
import { chatHistoryRoutes } from './routes/aichat.ts';
import { liveRoutes } from './live.ts';
import { sampleRoutes } from './routes/sample.ts';
import { kitchenAiRoutes } from './routes/kitchenai.ts';
import { pushRoutes } from './push.ts';
import { backupRoutes } from './backup.ts';
import { transferRoutes } from './routes/transfer.ts';
import { mcpRoutes } from './mcp.ts';
import { calendarSyncRoutes } from './gcal.ts';
import { krogerCartRoutes } from './kroger.ts';
import { denDutyRoutes } from './routes/denduty.ts';
import { ssoRoutes } from './oidc.ts';
import { apiDocsRoutes, collectRoutes } from './openapi.ts';

export async function buildApp(db: DatabaseSync, opts: { logger?: boolean; serveWeb?: boolean } = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 5 * 1024 * 1024, trustProxy: config.trustProxy, schemaErrorFormatter });
  requireObjectBodies(app);
  const apiRoutes = collectRoutes(app);
  await app.register(cookie, { secret: config.sessionSecret });
  // Shrinks scripts, styles and API answers about 3 times for anyone not behind a reverse proxy that already does it.
  // Live updates and AI replies write to the socket directly, so they stream as before.
  await app.register(compress, { global: true, threshold: 1024, encodings: ['br', 'gzip'] });
  installHardening(app);
  installAuth(app, db);

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message });
    if (err.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ error: err.message });
    req.log.error(err);
    return reply.status(500).send({ error: 'Something went wrong in the kitchen' });
  });

  app.get('/api/health', async () => {
    db.prepare('SELECT 1').get();
    return { ok: true, version: VERSION };
  });

  liveRoutes(app, db);
  registerAuthRoutes(app, db);
  accountRoutes(app, db);
  ssoRoutes(app, db);
  updateRoutes(app);
  homeRoutes(app, db);
  inventoryRoutes(app, db);
  recipeRoutes(app, db);
  shoppingRoutes(app, db);
  requestRoutes(app, db);
  mealPlanRoutes(app, db);
  feedRoutes(app, db);
  dealRoutes(app, db);
  integrationRoutes(app, db);
  kitchenOwlRoutes(app, db);
  mixologistRoutes(app, db);
  transferRoutes(app, db);
  mcpRoutes(app, db);
  calendarSyncRoutes(app, db);
  krogerCartRoutes(app, db);
  denDutyRoutes(app, db);
  chefRoutes(app, db);
  sampleRoutes(app, db);
  kitchenAiRoutes(app, db);
  pushRoutes(app, db);
  chatHistoryRoutes(app, db);
  backupRoutes(app, db, config.dataDir);
  apiDocsRoutes(app, apiRoutes, VERSION);

  await app.register(fastifyStatic, {
    root: path.join(config.dataDir, 'uploads'),
    prefix: '/uploads/',
    decorateReply: false,
    maxAge: '30d',
    immutable: true,
  });

  const hasWeb = opts.serveWeb !== false && fs.existsSync(path.join(config.webDist, 'index.html'));
  if (hasWeb) {
    await app.register(fastifyStatic, {
      root: config.webDist,
      prefix: '/',
      wildcard: false,
      // Built scripts and styles have a fingerprint in their names, so a browser can keep them for good.
      // Everything else (the page itself, sw.js, icons) is checked each visit so a new release shows up.
      setHeaders: (reply, file) => {
        if (file.includes(`${path.sep}assets${path.sep}`)) reply.header('cache-control', 'public, max-age=31536000, immutable');
      },
    });
  }
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith('/api/') || req.method !== 'GET' || !hasWeb) {
      return reply.status(404).send({ error: 'Not found' });
    }
    // Single-page app: let the browser router handle it.
    return reply.sendFile('index.html', config.webDist);
  });

  return app;
}
