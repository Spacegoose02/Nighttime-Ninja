---
title: Settings
nav_order: 2
---

# Settings

Server settings are environment variables. See [.env.example](https://github.com/Spacegoose02/Nighttime-Ninja/blob/main/.env.example).

## In the app

**Settings** has one page per tab, each with its own address, so you can bookmark or share a link to one:

| Group | Tab | Address | What's there |
| --- | --- | --- | --- |
| You | Profile | `/settings/profile` | Your name, avatar, pairing a tablet or phone, signing out |
| You | Look and feel | `/settings/appearance` | Theme, measurements, and this device's language, text size and font |
| You | Sign-in and security | `/settings/security` | Linked accounts (Tinyauth), password, two-factor, passkeys, signed-in devices |
| You | Reminders | `/settings/reminders` | Phone and browser notifications |
| Home | Home | `/settings/home` | Name, currency, pages to hide, join code, people, diets and allergies |
| Home | Kitchen | `/settings/kitchen` | Pantry places and categories, kitchen tools |
| Home | Connections | `/settings/connections` | Google Calendar, stores, Den Duty, tokens for Home Assistant and AI assistants |
| Home | Download and delete | `/settings/data` | Export the home, or delete it |
| Server admin | Sign-in | `/settings/sign-in` | Who can make an account, quick sign-in, [Tinyauth and other single sign-on](single-sign-on.md#tinyauth-sign-in-button-openid-connect) |
| Server admin | Users | `/settings/users` | Everyone on the server: admin rights, locked-out help, linking their Tinyauth account |
| Server admin | Server | `/settings/server` | AI helpers and backups |
| | About | `/settings/about` | Version and updates |

The search box finds the right tab by what's on it.

| Variable | What it does |
| --- | --- |
| `PUBLIC_URL` | The address people use, e.g. `https://kitchen.example.com`. Needed for Google sign-in and calendar links. |
| `DATA_DIR` | Where the SQLite database and photos live (`/data` in Docker). |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Turn on Google sign-in. See [docs/google-sign-in.md](google-sign-in.md). |
| `FORWARD_AUTH_HEADER`, `FORWARD_AUTH_EMAIL_HEADER`, `FORWARD_AUTH_NAME_HEADER`, `FORWARD_AUTH_TRUSTED` | Single sign-on through your reverse proxy (Tinyauth, Authelia). See [docs/single-sign-on.md](single-sign-on.md). |
| `SIGNUP_MODE` | `invite` (default, needs a home join code), `open`, or `closed`. Admins can change it in Settings. |
| `LOCAL_LOGIN` | Name-only quick sign-in: `lan` (home network only), `off`, or `anywhere`. |
| `TRUST_PROXY` | Reverse proxies allowed to set X-Forwarded headers. Defaults to loopback and private networks. |
| `SESSION_SECRET` | Optional. Generated and saved in the data folder if empty. |
| `KROGER_CLIENT_ID`, `KROGER_CLIENT_SECRET` | Optional, free from [developer.kroger.com](https://developer.kroger.com). Turns on live prices and sale matching, and sending the shopping list to a Kroger cart (see [Kroger cart](#kroger-cart) below). |
| `ANTHROPIC_API_KEY` | Optional, from [console.anthropic.com](https://console.anthropic.com). Turns on every AI feature: Chef Gordy, the Mixologist (Rocco), Plan my week, recipe photos and video import, nutrition estimates for ingredients the food databases can't match, and receipt scanning. `ANTHROPIC_MODEL` sets the default Claude model (`claude-opus-5-5`); admins can switch it in **Settings → Server**. Gordy and Rocco can also search the web (up to 3 searches a reply, billed to the same key, with sources listed under the reply); admins can turn that off in the same place. |
| `FDC_API_KEY` | Optional, free from [fdc.nal.usda.gov](https://fdc.nal.usda.gov/api-key-signup). Recipe nutrition comes from USDA FoodData Central (then Open Food Facts) without it, using USDA's shared `DEMO_KEY`, which allows about 30 lookups an hour. Each ingredient is looked up once and remembered, so most homes never need a key. |
| `NUTRITION_LOOKUPS` | Set to `off` to never contact USDA or Open Food Facts for nutrition. With AI set up, the AI then estimates every recipe. |
| `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` | Optional. Use your own AI server (Ollama, LM Studio, llama.cpp, vLLM) instead of Claude. See [AI helpers](ai.md). |
| `AI_MESSAGES_PER_HOUR` | How many AI requests one person can send per hour, so a busy household can't run up the Claude bill. Default `30`; `0` turns the cap off. |
| `ALLOW_PRIVATE_FETCH` | Recipe import and feeds won't fetch links that point into your home network. Set to `true` if you import from your own LAN servers. |
| `TZ` | Your time zone, e.g. `America/Chicago`. Reminders go out at 9 am (food about to expire) and 5 pm (tomorrow's meals) in this zone. Phone and browser reminders also need the site on https. |

## Putting it on the internet

1. Put it behind a reverse proxy with HTTPS (Nginx Proxy Manager, SWAG, Caddy, Traefik or a Cloudflare Tunnel) and set `PUBLIC_URL` to the https address. Passkeys and Google sign-in need this.
2. Keep `SIGNUP_MODE=invite` so only people with one of your homes' join codes can make accounts.
3. Everyone should set a password and turn on two-factor or add a passkey in **Settings → Sign-in and security**. Quick sign-in keeps working at home but is refused from the internet. (The app tells home from internet by IP address, so always go through the reverse proxy. If you forward a port straight to the container, set `LOCAL_LOGIN=off`. Also set it to `off` on **Docker Desktop (Windows and Mac)**, and behind any proxy that doesn't send `X-Forwarded-For`: there, every visitor arrives from a private address and would count as home.)
4. If someone gets locked out, an admin can hand them a temporary password or clear their two-factor in **Settings → Users**.

## Backups

The server copies its database into `backups/` inside the data folder every night (the last 7 are kept) and before every upgrade (the last 3). Admins can make one by hand and download any of them in **Settings → Server → Backups**.

Photos are stored in `uploads/` in the same data folder. To keep everything, back up the whole data folder.

To restore, press **Restore** next to a backup in **Settings → Server → Backups** (admins only). The server first saves how things are right now as a "Before a restore" backup (the last 3 are kept), then puts the whole database back to the backup you picked while it keeps running. To undo a restore, restore that "Before a restore" backup. A backup from an older release is brought up to date as it's restored; one from a newer release is refused. Photos in `uploads/` aren't changed, and anyone whose sign-in didn't exist yet in the backup has to sign in again.

You can still restore by hand: stop the server, replace `nighttime-ninja.db` in the data folder with the backup file (and delete any `nighttime-ninja.db-wal` and `nighttime-ninja.db-shm` next to it), and start it again.

## Kroger cart

Send a shopping list straight to a Kroger cart (Kroger, Ralphs, Fred Meyer, King Soopers, Smith's, Fry's and the other
Kroger stores) for pickup or delivery. Nighttime Ninja only adds to the cart. It can't see what's in it, check out, or
see orders, so you still review and pay on kroger.com or in the Kroger app.

1. In your app at [developer.kroger.com](https://developer.kroger.com), make sure the **Cart** and **Products** APIs are
   on, and add this **redirect URI**: `<PUBLIC_URL>/api/kroger/callback` (for example
   `https://kitchen.example.com/api/kroger/callback`). `PUBLIC_URL` must be set to the address people use.
2. Set `KROGER_CLIENT_ID` and `KROGER_CLIENT_SECRET` and restart.
3. A home manager picks the home's Kroger store in **Settings → Connections → Stores**, then presses **Connect Kroger**
   and signs in to the Kroger account whose cart should fill up.
4. Anyone in the home can then open **Shopping → List options → Send to Kroger cart**. Each item still to buy is matched
   to a product at your store. Untick anything you don't want, pick a different product or amount, choose **Pickup** or
   **Delivery**, and press **Add to cart**. The product you picked for an item is remembered for next time.

Items are added to what's already in the cart, so sending the same list twice doubles it. Measured items ("2 lb
chicken") go in as one package; counted items ("3 lemons") go in as that many. The Kroger sign-in is kept encrypted with
the session secret. **Disconnect** forgets it; whatever is already in the Kroger cart stays there.
