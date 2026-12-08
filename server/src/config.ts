import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

function bool(v: string | undefined): boolean | undefined {
  if (v == null || v === '') return undefined;
  return /^(1|true|yes|on)$/i.test(v);
}

/** Without SESSION_SECRET, generate one once and keep it in the data folder so sign-ins survive restarts. */
function generatedSecret(): string {
  const dir = path.resolve(process.env.DATA_DIR || './data');
  const file = path.join(dir, '.session-secret');
  try {
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
    const secret = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(file, secret, { mode: 0o600 });
    return secret;
  } catch (err) {
    throw new Error(`Can't write to the data folder ${dir}. In Docker, set PUID/PGID to the folder's owner (Unraid: 99/100). ${(err as Error).message}`);
  }
}

function list(v: string | undefined): string[] {
  return (v || '').split(',').map((s) => s.trim()).filter(Boolean);
}

const googleClientId = process.env.GOOGLE_CLIENT_ID || '';
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET || '';
const port = Number(process.env.PORT || 8080);

export const config = {
  port,
  host: process.env.HOST || '0.0.0.0',
  // Only believe X-Forwarded-* headers from proxies on this machine or the local network, so nobody on the
  // internet can fake their address or protocol. Set TRUST_PROXY to a list of IPs/CIDRs to change it.
  trustProxy: (process.env.TRUST_PROXY || 'loopback,linklocal,uniquelocal').split(',').map((s) => s.trim()).filter(Boolean),
  publicUrl: (process.env.PUBLIC_URL || `http://localhost:${port}`).replace(/\/$/, ''),
  dataDir: path.resolve(process.env.DATA_DIR || './data'),
  sessionSecret: process.env.SESSION_SECRET && process.env.SESSION_SECRET !== 'change-me'
    ? process.env.SESSION_SECRET
    : generatedSecret(),
  google: googleClientId && googleClientSecret ? { clientId: googleClientId, clientSecret: googleClientSecret } : null,
  // Name-only "quick sign-in": off, lan (home network addresses only) or anywhere. Admins can change it in the app.
  // ALLOW_LOCAL_LOGIN=true from older versions now means "lan".
  localLogin: process.env.LOCAL_LOGIN
    || (bool(process.env.ALLOW_LOCAL_LOGIN) === false ? 'off' : bool(process.env.ALLOW_LOCAL_LOGIN) ? 'lan' : null)
    || (googleClientId && googleClientSecret ? 'off' : 'lan'),
  // Who may create an account: open, invite (needs a home join code) or closed. The first account is always allowed.
  signupMode: process.env.SIGNUP_MODE || 'invite',
  // Trust a username header from a reverse proxy that already signed the person in (Tinyauth, Authelia, Authentik
  // outposts, oauth2-proxy...). Only honored on requests that come straight from FORWARD_AUTH_TRUSTED addresses.
  forwardAuth: process.env.FORWARD_AUTH_HEADER
    ? {
      userHeader: process.env.FORWARD_AUTH_HEADER.toLowerCase(),
      emailHeader: (process.env.FORWARD_AUTH_EMAIL_HEADER || 'remote-email').toLowerCase(),
      nameHeader: (process.env.FORWARD_AUTH_NAME_HEADER || 'remote-name').toLowerCase(),
      // Only the proxy itself may vouch for people. Defaults to this machine; list your proxy's address (or its Docker
      // network) in FORWARD_AUTH_TRUSTED. "private" (every LAN and Docker address) still works but is too broad for most.
      trusted: list(process.env.FORWARD_AUTH_TRUSTED || 'loopback'),
    }
    : null,
  kroger: process.env.KROGER_CLIENT_ID && process.env.KROGER_CLIENT_SECRET
    ? { clientId: process.env.KROGER_CLIENT_ID, clientSecret: process.env.KROGER_CLIENT_SECRET }
    : null,
  // Mixologist chat and drink ideas. The key stays on the server; the browser never sees it.
  anthropic: process.env.ANTHROPIC_API_KEY
    ? { apiKey: process.env.ANTHROPIC_API_KEY, model: process.env.ANTHROPIC_MODEL || 'claude-opus-5-5' }
    : null,
  // Your own AI server (Ollama, LM Studio, llama.cpp, vLLM…) with an OpenAI-compatible API. When set, it's used instead of Claude.
  localAi: process.env.AI_BASE_URL
    ? { baseUrl: process.env.AI_BASE_URL, model: process.env.AI_MODEL || 'llama3.1', apiKey: process.env.AI_API_KEY || null }
    : null,
  // Nutrition from USDA FoodData Central (free key at fdc.nal.usda.gov; DEMO_KEY works for light use) and Open Food Facts.
  nutrition: {
    lookups: process.env.NUTRITION_LOOKUPS !== 'off',
    usdaKey: process.env.FDC_API_KEY || 'DEMO_KEY',
    usdaUrl: (process.env.FDC_API_URL || 'https://api.nal.usda.gov/fdc/v1').replace(/\/$/, ''),
    offUrl: (process.env.OFF_API_URL || 'https://world.openfoodfacts.org').replace(/\/$/, ''),
  },
  webDist: path.resolve(process.env.WEB_DIST || fileURLToPath(new URL('../../web/dist', import.meta.url))),
};
