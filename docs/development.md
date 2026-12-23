---
title: Development
nav_order: 10
---

# Development

Requires Node.js 24 or newer. Node 26 is recommended: it is what the Docker image ships and what CI tests on (the version is kept in `.nvmrc`).

```bash
npm install
npm run dev:server   # API on http://localhost:8080
npm run dev:web      # app on http://localhost:5173 (proxies /api)
npm test
npm run typecheck
```

| Folder | What's in it |
| --- | --- |
| `server/` | Fastify API using Node's built-in SQLite. TypeScript runs directly on Node 24 or newer, no build step. |
| `web/` | React + Vite app, plus the Capacitor Android config. |
| `shared/` | Unit conversion, the standard recipe format and importers, item icons. Used by both. |
| `apps/launcher/` | The “pick your server” page used by the Android and Windows apps. |
| `apps/desktop/` | Electron wrapper for the Windows EXE. |
| `unraid/` | Unraid Community Applications template. |

## The API reference

The API reference is built from the server's own routes: each route's request shape (from `server/src/schemas.ts`) and the comment written above it in the code. A running server serves it at `/api/docs`, with the OpenAPI 3.1 document at `/api/openapi.json`, so those always match the code. When you add or change a route, give it a one-line comment saying what it does and a `schema: body(...)` for the fields it takes, then refresh the copy on the documentation site.

What a route answers with is written down in `server/src/apishapes.ts` for the main routes. If you change what one of those sends back, update its shape there too: `server/src/openapi.test.ts` calls each of them and fails when a field is missing from the shape or the shape lists one the route doesn't send.



```bash
npm run api-docs            # rewrites docs/api.md and docs/openapi.json
npm run api-docs -- --check # exits 1 if they're out of date
```

Building the apps yourself:

```bash
npm run dist --workspace apps/desktop          # Windows installer + portable EXE in apps/desktop/release
cd web && npx cap add android && npx cap open android   # then Build → Build APK in Android Studio
```

Tagging a release (`git tag v0.1.0 && git push --tags`) builds the Docker image, the EXE and the APK in GitHub Actions.

To publish a signed Android release instead of a debug build, add four repository secrets: `ANDROID_KEYSTORE_BASE64` (your `.jks` file, base64-encoded), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`. Keep the keystore safe: every future update has to be signed with the same key. Phones that installed an older debug-signed APK need to uninstall it once before installing the signed one.

See [CONTRIBUTING.md](https://github.com/Spacegoose02/Nighttime-Ninja/blob/main/CONTRIBUTING.md) for how to send a change.
