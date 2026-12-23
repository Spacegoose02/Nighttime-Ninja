// The API reference. Every route the server registers is collected as it's added, with the request shape it checks
// (from schemas.ts) and the comment written above it in the code, and turned into an OpenAPI 3.1 document.
// Because it's built from the running routes, the reference can't drift from what the server actually accepts.
// Served at /api/openapi.json, with a readable page at /api/docs. `npm run api-docs` writes the same document into
// docs/ for the documentation site.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance, FastifySchema } from 'fastify';
import { responseSchema, SHAPES } from './apishapes.ts';

type Json = Record<string, unknown>;

export interface CollectedRoute {
  method: string;
  url: string;
  schema: FastifySchema | undefined;
  /** Where the route was registered, so the comment above it can be read. */
  source: { file: string; line: number } | null;
}

const SERVER_SRC = path.dirname(fileURLToPath(import.meta.url));
const SELF = fileURLToPath(import.meta.url);

/** The first line of server code (not Fastify's, not this file's) in the call stack that registered a route. */
function callerInServer(): CollectedRoute['source'] {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 60;
  const holder: { stack?: string } = {};
  Error.captureStackTrace(holder);
  Error.stackTraceLimit = limit;
  for (const line of (holder.stack ?? '').split('\n').slice(1)) {
    const m = /\(?((?:file:\/\/)?[^\s()]+):(\d+):\d+\)?$/.exec(line.trim());
    if (!m) continue;
    let file = m[1];
    if (file.startsWith('file://')) {
      try {
        file = fileURLToPath(file);
      } catch {
        continue;
      }
    }
    if (file === SELF || file.includes(`${path.sep}node_modules${path.sep}`) || !file.startsWith(SERVER_SRC)) continue;
    if (file.endsWith(`${path.sep}schemas.ts`)) continue;
    return { file, line: Number(m[2]) };
  }
  return null;
}

/** Records every /api route from here on. Call it before any routes are added. */
export function collectRoutes(app: FastifyInstance): CollectedRoute[] {
  const routes: CollectedRoute[] = [];
  app.addHook('onRoute', (route) => {
    if (!route.url.startsWith('/api/') || route.url.startsWith('/api/docs/')) return;
    for (const method of ([] as string[]).concat(route.method)) {
      if (method === 'HEAD' || method === 'OPTIONS') continue;
      routes.push({ method, url: route.url, schema: route.schema, source: callerInServer() });
    }
  });
  return routes;
}

const fileCache = new Map<string, string[]>();
function sourceLines(file: string): string[] {
  let lines = fileCache.get(file);
  if (!lines) {
    try {
      lines = fs.readFileSync(file, 'utf8').split('\n');
    } catch {
      lines = [];
    }
    fileCache.set(file, lines);
  }
  return lines;
}

/** The `//` or `/** *\/` comment directly above a route, as plain text. */
export function commentAbove(lines: string[], lineNumber: number): string {
  const out: string[] = [];
  let i = lineNumber - 2;
  const at = (n: number) => (lines[n] ?? '').trim();
  if (at(i).endsWith('*/')) {
    // A block comment: walk up to its start.
    const block: string[] = [];
    while (i >= 0) {
      block.unshift(at(i));
      if (at(i).startsWith('/*')) break;
      i--;
    }
    for (const l of block) {
      const t = l.replace(/^\/\*\*?/, '').replace(/\*\/$/, '').replace(/^\*\s?/, '').trim();
      if (t) out.push(t);
    }
    return out.join(' ');
  }
  while (i >= 0 && at(i).startsWith('//')) {
    out.unshift(at(i).replace(/^\/\/\s?/, ''));
    i--;
  }
  return out.join(' ').trim();
}

/**
 * Cleans up a route's comment. Section dividers ("----- passkeys -----") name a group of routes, not this one, so a
 * divider of a word or two is dropped; a longer one ("----- password sign-in, then a two-factor code -----") is kept.
 * A comment that's just a field list ("{ url, token }") says less than the schema does, so it's dropped too.
 */
export function cleanComment(text: string): string {
  let t = text.trim();
  if (/^-{3,}/.test(t)) {
    t = t.replace(/^-+\s*/, '').replace(/\s*-+$/, '');
    if (t.split(/\s+/).length < 3) return '';
  }
  if (t.startsWith('{')) return '';
  // "listId moves the item..." starts with a name from the code; leave its case alone.
  return t && !/^[a-z]+[A-Z]/.test(t) ? t[0].toUpperCase() + t.slice(1) : t;
}

/** "Adds a thing (with more). And more." -> "Adds a thing (with more)". Abbreviations like "e.g." don't end it. */
export function firstSentence(text: string): string {
  const safe = text.replace(/\b(e\.g|i\.e|etc|vs)\./g, (m) => m.replace(/\./g, '\u2024'));
  const m = /^(.+?[.!?:])(\s|$)/.exec(safe);
  const s = (m ? m[1] : safe).replace(/[.:]$/, '').replace(/\u2024/g, '.');
  return s.length > 120 ? `${s.slice(0, 117)}...` : s;
}

const singular = (w: string) => w.replace(/([^s])s$/, '$1');
const cap = (w: string) => w[0].toUpperCase() + w.slice(1);

/** A fallback name for routes without a comment, from the method and path: "PATCH /items/:itemId" -> "Update item". */
export function defaultSummary(method: string, url: string): string {
  const segs = url.split('/').filter((p) => p && p !== 'api');
  const isParam = (p: string | undefined) => !!p && (p.startsWith(':') || p === '*');
  const last = segs.at(-1)!;
  const words = (p: string) => p.replace(/[-_]/g, ' ').replace(/\.json$/, '');
  if (isParam(last)) {
    const what = singular(words(segs.at(-2) ?? 'item'));
    // POST /recipes/copy/:slug -> "Copy recipe".
    if (method === 'POST' && segs.length >= 3) return `${cap(words(segs.at(-2)!))} ${singular(words(segs.at(-3)!))}`;
    return `${{ GET: 'Get', PUT: 'Replace', PATCH: 'Update', DELETE: 'Delete', POST: 'Send' }[method] ?? method} ${what}`;
  }
  const parent = segs.at(-2);
  const underHome = parent === ':homeId';
  // An action on one thing: POST /recipes/:id/cook -> "Cook (recipe)".
  if (isParam(parent) && !underHome) return method === 'GET' ? cap(words(last)) : `${cap(words(last))} (${singular(words(segs.at(-3) ?? ''))})`;
  // A collection under its owner, or a plain endpoint.
  if (method === 'GET') return underHome ? `List ${words(last)}` : cap(words(last));
  if (method === 'POST') return underHome ? `Add ${singular(words(last))}` : `${cap(words(last))}${parent && !isParam(parent) ? ` (${words(parent)})` : ''}`;
  return `${{ PUT: 'Set', PATCH: 'Update', DELETE: 'Delete' }[method] ?? method} ${words(last)}`;
}

const TAGS: Record<string, string> = {
  homes: 'Homes', auth: 'Sign-in', me: 'Account', account: 'Account', accounts: 'Account', admin: 'Server admin',
  items: 'Pantry', history: 'Pantry', barcode: 'Pantry', waste: 'Pantry', 'item-suggestions': 'Pantry', inventory: 'Pantry',
  recipes: 'Recipes', shopping: 'Shopping', mealplan: 'Meal plan', 'meal-plan': 'Meal plan', feeds: 'Feed', deals: 'Deals',
  ha: 'Home Assistant', voice: 'Voice', mcp: 'MCP', denduty: 'Den Duty', 'den-duty': 'Den Duty', chef: 'Chef Gordy',
  mixologist: 'Mixologist', bar: 'Mixologist', push: 'Notifications', backups: 'Backups', backup: 'Backups',
  health: 'Server', version: 'Server', updates: 'Server', live: 'Live updates', events: 'Live updates',
  kitchenowl: 'Import and export', import: 'Import and export', export: 'Import and export', transfer: 'Import and export',
  calendar: 'Calendar', gcal: 'Calendar', sso: 'Sign-in', oidc: 'Sign-in', passkeys: 'Sign-in', tokens: 'Homes',
  members: 'Homes', ai: 'AI', 'ai-chats': 'AI', chats: 'AI', 'sample-data': 'Homes', nutrition: 'Recipes', equipment: 'Homes',
  'calendar-token': 'Calendar', 'ingredient-links': 'Recipes', 'join-code': 'Homes', labels: 'Homes', uploads: 'Homes',
  'store-layouts': 'Shopping', stores: 'Deals', public: 'Recipes', token: 'Homes', pantry: 'Pantry',
  'openapi.json': 'Reference', docs: 'Reference',
};

/** Groups a route by its first meaningful path part: /api/homes/:homeId/items/... is "Pantry". */
export function tagFor(url: string): string {
  const parts = url.split('/').filter(Boolean).slice(1); // drop "api"
  let key = parts[0] ?? 'api';
  if (key === 'homes' && parts[1]?.startsWith(':') && parts[2] && !parts[2].startsWith(':')) key = parts[2];
  return TAGS[key] ?? key.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

/** Fastify's :name and * become OpenAPI's {name}. */
const toOpenApiPath = (url: string) => url.replace(/:([A-Za-z0-9_]+)/g, '{$1}').replace(/\*$/, '{wildcard}');

const opId = (method: string, url: string) =>
  method.toLowerCase() +
  url
    .split(/[/\-_*]/)
    .filter((p) => p && p !== 'api')
    .map((p) => (p.startsWith(':') ? `By${p[1].toUpperCase()}${p.slice(2)}` : p[0].toUpperCase() + p.slice(1)))
    .join('');

export function buildOpenApi(routes: CollectedRoute[], version: string): Json {
  const paths: Record<string, Json> = {};
  const usedIds = new Set<string>();
  const tags = new Set<string>();
  const sorted = [...routes].sort((a, b) => a.url.localeCompare(b.url) || a.method.localeCompare(b.method));
  for (const r of sorted) {
    const p = toOpenApiPath(r.url);
    const comment = r.source ? cleanComment(commentAbove(sourceLines(r.source.file), r.source.line)) : '';
    // A one-word comment ("Yes") is fine above the code but not as a route's name.
    const first = comment ? firstSentence(comment) : '';
    const summary = first.includes(' ') ? first : defaultSummary(r.method, r.url);
    let id = opId(r.method, r.url);
    while (usedIds.has(id)) id += '_';
    usedIds.add(id);
    const tag = tagFor(r.url);
    tags.add(tag);
    const op: Json = {
      operationId: id,
      tags: [tag],
      summary,
      ...(comment && summary !== comment.replace(/[.:]$/, '') ? { description: comment } : {}),
    };
    const params = [...r.url.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    if (r.url.endsWith('*')) params.push({ name: 'wildcard', in: 'path', required: true, schema: { type: 'string' } });
    const query = r.schema?.querystring as Json | undefined;
    if (query && typeof query.properties === 'object') {
      const required = (query.required as string[] | undefined) ?? [];
      for (const [name, schema] of Object.entries(query.properties as Record<string, Json>)) {
        params.push({ name, in: 'query', required: required.includes(name), schema } as never);
      }
    }
    if (params.length) op.parameters = params;
    const bodySchema = r.schema?.body as Json | undefined;
    if (bodySchema && r.method !== 'GET' && r.method !== 'DELETE') {
      op.requestBody = { required: Array.isArray(bodySchema.required) && bodySchema.required.length > 0, content: { 'application/json': { schema: bodySchema } } };
    } else if (bodySchema && r.method === 'DELETE' && bodySchema.properties) {
      op.requestBody = { required: false, content: { 'application/json': { schema: bodySchema } } };
    }
    const shape = responseSchema(r.method, r.url);
    op.responses = {
      200: shape ? { description: 'Success.', content: { 'application/json': { schema: shape } } } : { description: 'Success. Most routes answer with JSON.' },
      '4XX': { $ref: '#/components/responses/Error' },
    };
    paths[p] ??= {};
    paths[p][r.method.toLowerCase()] = op;
  }

  return {
    openapi: '3.1.0',
    info: {
      title: 'Nighttime Ninja API',
      version,
      license: { name: 'MIT', identifier: 'MIT' },
      description: [
        'The HTTP API behind the Nighttime Ninja web app, its phone and desktop apps, and integrations such as Home Assistant, voice assistants, Den Duty and MCP.',
        '',
        '**Signing in.** Send one of these with each request:',
        '',
        '- A home API token (starts with `nnk_`) as `Authorization: Bearer nnk_...`. A home manager creates one under **Settings → Connections → Home Assistant, AI assistants and automations**. A token belongs to one home and works on that home\'s routes (`/api/homes/{homeId}/...`), `/api/mcp` and `/api/token/home`, with a member\'s rights: it can read and update the home but not manage it. A token made with **Read only** ticked can only read (GET) and use the MCP tools that look.',
        '- A session, from signing in (`POST /api/auth/...`), as the `nn_session` cookie or as `Authorization: Bearer <session id>`. Sessions act as the person who signed in.',
        '',
        '**Requests and errors.** Bodies are JSON. Fields are checked before a route runs; a wrong type gets a `400` with a sentence that names the field, such as `{"error": "quantity should be a number"}`. Unknown fields are ignored, so newer and older apps keep working. Every error has the shape `{"error": "..."}`.',
        '',
        '**Versions.** This document describes the version in `info.version`. Routes can change between releases, so check the changelog when you upgrade.',
      ].join('\n'),
    },
    servers: [{ url: '/', description: 'This server' }],
    security: [{ homeToken: [] }, { sessionCookie: [] }],
    tags: [...tags].sort().map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: {
        homeToken: { type: 'http', scheme: 'bearer', description: 'A home API token (`nnk_...`) or a session id.' },
        sessionCookie: { type: 'apiKey', in: 'cookie', name: 'nn_session', description: 'The signed session cookie set when someone signs in.' },
      },
      schemas: {
        ...SHAPES,
        Error: { type: 'object', properties: { error: { type: 'string', description: 'What went wrong, in a sentence a person can act on.' } }, required: ['error'] },
      },
      responses: {
        Error: { description: 'The request was turned away: a bad field (400), not signed in (401), not allowed (403) or not found (404).', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
      },
    },
  };
}

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Nighttime Ninja API</title>
<link rel="stylesheet" href="/api/docs/docs.css">
<script src="/api/docs/docs.js" defer></script>
</head>
<body>
<header><h1>Nighttime Ninja API</h1><input id="q" type="search" placeholder="Filter routes" aria-label="Filter routes"><a href="/api/openapi.json" download="nighttime-ninja-openapi.json">openapi.json</a></header>
<main id="app"><p>Loading…</p></main>
</body>
</html>`;

const assetsDir = path.join(SERVER_SRC, 'apidocs');

/** /api/openapi.json and the /api/docs page. Both are public: they describe the code, which is open source. */
export function apiDocsRoutes(app: FastifyInstance, routes: CollectedRoute[], version: string): void {
  let cached: string | null = null;
  app.get('/api/openapi.json', async (_req, reply) => {
    cached ??= JSON.stringify(buildOpenApi(routes, version));
    return reply.type('application/json; charset=utf-8').send(cached);
  });
  const page = (_req: unknown, reply: import('fastify').FastifyReply) =>
    reply
      .type('text/html; charset=utf-8')
      .header('content-security-policy', "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
      .send(PAGE);
  app.get('/api/docs', page);
  for (const name of ['docs.js', 'docs.css']) {
    const body = fs.readFileSync(path.join(assetsDir, name), 'utf8');
    const type = name.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8';
    app.get(`/api/docs/${name}`, async (_req, reply) => reply.type(type).send(body));
  }
}
