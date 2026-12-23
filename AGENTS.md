# Working on Nighttime Ninja

Nighttime Ninja is a self-hosted kitchen manager. It has a Fastify API on Node's built-in SQLite, a React and Vite web app, and Android and Windows wrappers. This file is for AI coding agents and for anyone new to the code. [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/development.md](docs/development.md) have the full versions.

## Commands

Node.js 24 or newer is required (`.nvmrc` has the version CI uses). The server runs its TypeScript directly, with no build step.

```bash
npm install
npm run dev:server        # API on http://localhost:8080
npm run dev:web           # app on http://localhost:5173, proxying /api
npm test                  # node --test for shared/ and server/, then Vitest for web/
npm run typecheck         # tsc for server and web
npm run lint              # Biome, then the translation check
npm run build             # the web app
npm run api-docs          # rewrites docs/api.md and docs/openapi.json from the routes
npm run test:e2e          # Playwright; needs `npx playwright install chromium` once
```

To run a single server test file, use `node --test server/src/api.test.ts`. Add `--test-name-pattern="MCP"` to run only the tests whose names match. Before you call a change done, run lint, typecheck, test and build. That's what CI runs.

## Where things are

| Path | What's there |
| --- | --- |
| `server/src/app.ts` | Builds the Fastify app and registers every route |
| `server/src/routes/` | One file per area: `recipes.ts`, `shopping.ts`, `inventory.ts` (the pantry), `mealplan.ts`, `chef.ts` (Chef Gordy), `mixologist.ts`… |
| `server/src/db.ts` | The schema, as a list of migrations |
| `server/src/auth.ts` | Sessions, home API tokens (`nnk_…`) and `homeCtx()`, which every home route starts with |
| `server/src/mcp.ts` | The MCP server for AI assistants, at `POST /api/mcp` |
| `server/src/claude.ts` | Which Claude model is used, calls to Claude, and refusal fallbacks. Prices are in `aiusage.ts` |
| `server/src/openapi.ts`, `apishapes.ts` | The API reference: request shapes come from route schemas, response shapes from `apishapes.ts` |
| `shared/` | Code the server and the web app share: units, the recipe format and importers, the item catalog |
| `web/src/pages/`, `web/src/components/` | One React component per page, plus shared pieces |
| `e2e/` | Playwright tests |

## Rules that are easy to miss

- **Migrations only get added.** Put a new entry at the end of `MIGRATIONS` in `server/src/db.ts`, and never edit one that has shipped. If you add a migration, update the "older backup" test in `server/src/backup.test.ts`, which undoes the newest migrations.
- **Home routes start with `homeCtx(db, req)`** (`'manager'` for settings), and every query filters by `home_id`. A home API token acts as a member of one home. A read-only token can only make `GET` requests and use the MCP tools that look.
- **Request bodies** are described with the helpers in `server/src/schemas.ts`. Give each route a one-line comment above it saying what it does. The API reference is built from those comments.
- **If you change what a main route returns**, update its shape in `server/src/apishapes.ts`. `openapi.test.ts` checks the fields match. After changing routes, run `npm run api-docs`.
- **Words people see** are short, plain and friendly, and error messages say what to do next (`throw new HttpError(400, 'Give the list a name')`). In the web app, wrap them in `t('…')` and add the Spanish to `web/src/locales/es.json`. `npm run lint` fails on missing translations.
- **Live updates:** any successful non-GET request to `/api/homes/:homeId/<area>/…` tells the home's other screens to reload `<area>` (see `live.ts`). Code that changes things outside such a request, like MCP, calls `publish()` itself.
- **Shopping list adds** go through `addShoppingItem()`, which merges amounts that can be added together. Then call `listAdded()` so the rest of the home gets a notification.
- **AI features share their workings with the app.** `findRecipes` (chef.ts) and `cookRecipe` (recipes.ts) are used by Gordy, the app and MCP alike, so reuse them instead of writing a second version.
- **Tests:** add or update one for anything you fix or add. Server tests build the app with `buildApp(openMemoryDb(), { serveWeb: false })`, sign in with `POST /api/auth/local` (set `ALLOW_LOCAL_LOGIN=true`), and call routes with `app.inject`. See `server/src/api.test.ts`.
- **UI style:** use `<Icon name="…" />` for buttons and navigation (emoji are for food), and the variables in `web/src/styles/tokens.css` and `themes.css` rather than hard-coded colours.
- **No secrets** in code, tests, fixtures or screenshots. The repository is public.
