# Changelog

Every release, newest first. The full notes for each one are on its [GitHub release page](https://github.com/Spacegoose02/Nighttime-Ninja/releases).

## [0.28.1](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.28.1) - 2026-12-28

A right-click menu for the Windows app.

- **Right-click works in the Windows app:** cut, copy, paste and select all, spelling fixes in text boxes, and Copy link on links.

## [0.28.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.28.0) - 2026-12-23

Much more for AI assistants over MCP, read-only API tokens, adding things to the list when they run low, price per unit, and six bug fixes.

- **More MCP tools:** assistants can now check pantry alerts, see what you can make, check off the list, update the pantry, mark things running low, plan meals, cook a recipe and import one (6 tools become 14). Search, recipes, lists and the meal plan tools got smarter too. See [docs/mcp.md](docs/mcp.md).
- **Read-only API tokens:** a new **Read only** checkbox in Settings → Connections makes a token that can only look.
- **Add to the list when running low:** a new setting in Settings → Home (off by default) puts a pantry item on the shopping list when it runs low or runs out.
- **Price per unit:** Shopping → Spending compares the price per pound, liter or each at every store, cheapest first.
- **Fixes:** shopping amounts that can't be added together get their own line instead of being lost, "I cooked this" says what it couldn't take out, no more double sends to Claude, notifications for things added with an API token, and undo after a pantry change points at the right entry.
- **Claude models:** Opus 5.6, Sonnet 5.6 and Fable 5.2 are in the picker, and Opus 5.6 is the new default.
- **For developers:** the [API reference](docs/api.md) shows what the main routes return, and there's an [AGENTS.md](AGENTS.md) for AI coding agents.

## [0.27.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.27.0) - 2026-12-14

A fresh look for the raccoon, the app icon and every avatar, and new pantry icons.

- **New look:** the raccoon mascot, the app icon (web, Windows and Android), Chef Gordy, Mixologist Rocco and all 12 kitchen role avatars are redrawn in one soft, matching style. Avatars people already picked carry over.
- **New pantry icons:** Turkey, Duck, Maple syrup, Knife, Razor, Grill fuel and Potted plant.
- **Updates:** Electron 45.6.2 for the Windows app, SimpleWebAuthn 14.2 for passkeys, and newer icons.

## [0.26.1](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.26.1) - 2026-12-10

A feature guide with screenshots in the docs, and dependency updates.

- **Feature guide:** a new [Using the app](docs/guide/index.md) section in the docs tours Recipes, Pantry, Shopping, the meal plan, Chef Gordy and the Mixologist, Deals and Feed, and your home settings, with screenshots. The docs home page is back in step with the README.
- **Updates:** Electron 45.6.1 for the Windows app, newer icons, and newer GitHub Actions.

## [0.26.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.26.0) - 2026-12-10

Ingredient swaps, Kroger cart, backup restore from Settings, offline use, faster loading, an API reference and security fixes.

- **Ingredient swaps:** the ready-to-cook check suggests swaps for missing ingredients and marks the ones you can make from the pantry. With AI set up, Gordy can suggest one too.
- **Send to Kroger cart:** match the shopping list to products at your Kroger store and add them to your cart for pickup or delivery. Needs the Cart API and a redirect URI in your Kroger developer app; see [docs/settings.md](docs/settings.md#kroger-cart).
- **Restore a backup:** admins can restore from Settings → Server → Backups without stopping the server. The current database is saved first so a restore can be undone.
- **Offline:** every page opens offline, and recipes you've opened can be cooked from with no connection. A note shows when you're offline.
- **Faster and friendlier:** compressed responses, cached built files, a much faster recipe list, helpful empty and not-found screens, phone layout fixes, and Undo when deleting a recipe.
- **API reference:** `/api/docs` and `/api/openapi.json` on every server, and [docs/api.md](docs/api.md).
- **Security:** fixes for fetching private addresses, join-code guessing and small leaks. KitchenOwl server import is managers-only. `FORWARD_AUTH_TRUSTED` now defaults to `loopback`: set it to your proxy's address or network if the proxy runs in another container.
- **Updates:** Android app on Capacitor 9 (Android 8.0+, local network permission on Android 17), @fastify/static 11, Vite 8.4.

## [0.25.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.25.0) - 2026-11-30

Voice adds, real nutrition data, item sizes for I cooked this, and sharing recipes from your phone.

- **Add to the list by voice:** "add milk and eggs to the Costco list" from Siri Shortcuts, Home Assistant Assist, or Google Assistant through Home Assistant. Setup is in [docs/voice.md](docs/voice.md).
- **Real nutrition data:** recipe nutrition now comes from USDA FoodData Central, then Open Food Facts, with AI only filling gaps, so it works without AI set up. The meal plan shows calories and protein per day and weekly averages. Optional new setting `FDC_API_KEY` raises the USDA lookup limit; `NUTRITION_LOOKUPS=off` turns lookups off.
- **Item sizes and unit conversions:** I cooked this takes the right amount from the pantry when units differ ("1/2 cup chopped onion" from "3 onions", a 15 oz can from beans kept by the ounce). Pantry items can have a size ("each jar holds 2 cups"). The same conversions improve the ready-to-cook check, cost estimates and the meal plan shopping list.
- **Share recipes from your phone:** the installed web app shows up in the phone's Share menu and opens the recipe importer (Android and desktop Chrome; not supported by Safari on iPhone).

## [0.24.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.24.0) - 2026-11-30

Shopping list alerts you can rely on, item suggestions while you add, and everything from 0.23.0 and 0.22.0.

- **Shopping list alerts:** when someone else adds to a list, you get one notification a couple of minutes after they finish (e.g. "Sam added 5 things to Costco") instead of only the first item. Adds from recipes, the meal plan, the pantry, Gordy, Rocco and approved kid requests now count too, and items removed before it goes out are left out.
- **Item suggestions:** typing an item name in Add to pantry or the shopping list's quick add now shows things the home has or has had: pantry items (out-of-stock ones too), things bought before and deleted pantry items. Picking a past pantry item fills in its unit, category, place, icon, barcode and low-warning level; picking one already in the pantry opens it instead of making a duplicate. In quick add, the amount you typed is kept (`2 oat` adds "2 Oat milk").
- **Includes 0.23.0 and 0.22.0:** neither was published as a release, so their changes, including the Chef Gordy fix, ship here.
- **Updates:** the Docker image now runs on Node 26, and dependencies are up to date (including web-push 4).

## 0.23.0 - 2026-11-29 (shipped in 0.24.0)

Suggestions while you add items. Prepared but never published; its changes are listed under 0.24.0.

## 0.22.0 - 2026-11-28 (shipped in 0.24.0)

Chef Gordy's shopping-trip ideas now show up when you ask.

- **Pantry and shopping-trip ideas, every time:** asking "what can I cook tonight with what I have?" now gets both groups, pantry dishes and new dishes worth a shopping trip. Say "only what I have", "nothing to buy" or "use up" to get pantry dishes only.

## [0.21.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.21.0) - 2026-11-28

Chef Gordy plans around your pantry and your shopping lists.

- **Pantry dishes and ones worth shopping for:** ask Gordy what to cook and he now gives two groups, dishes you can make from the pantry and new dishes worth a shopping trip, each with a "To buy" line. He knows your shopping lists and can add items to the one you name. Perfect-my-recipe meal ideas now mix pantry dishes with at least one new idea.

## [0.20.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.20.0) - 2026-11-15

Chef Gordy knows your recipe book.

- **Chef Gordy reads the recipe book:** in chat, Gordy can now search the household's saved recipes and open one, along with your notes, rating and what's in the pantry. He only sees the current home's recipes.

## [0.19.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.19.0) - 2026-11-15

A tidier Settings, and a "Sign in with Tinyauth" button.

- **Settings in tabs:** each tab has its own page (`/settings/profile`, `/settings/sign-in`, ...), grouped into You, Home and Server admin, with a side menu on tablets and a scrolling tab row on phones. Old `/settings?section=` links still land in the right place.
- **Sign in with Tinyauth:** a server admin sets it up in Settings → Sign-in. The page shows the redirect URI to add in Tinyauth, takes the issuer, client ID and secret (stored sealed, never sent back), and can test the connection. Authelia, Pocket ID, Authentik and other OpenID Connect providers work the same way. See docs/single-sign-on.md.
- **Account linking:** link your own account in Settings → Sign-in and security, or an admin links anyone by Tinyauth username in Settings → Users.

## [0.18.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.18.0) - 2026-11-14

Linking up with the family's other apps.

- **Single sign-on through your reverse proxy:** set `FORWARD_AUTH_HEADER` (and `FORWARD_AUTH_TRUSTED`) and Tinyauth, Authelia or another forward-auth proxy signs people in. Headers are only trusted from the proxy's own address. See docs/single-sign-on.md, including one Tinyauth for Nighttime Ninja, Den Duty and BookBandit.
- **Ask a kid to help:** link Den Duty in Settings → Home → Den Duty (address, home id, a control token, stored encrypted) and each Little helpers job on a recipe gets an "Ask … to help" button per kid. It becomes a one-off chore for today in Den Duty, worth the points you pick. See docs/den-duty.md.
- **Recipes that stay private:** apps can save recipes with `noPublicShare: true` (on `POST /recipes/import` with `save`, and on `POST /recipes`). Those recipes, and variations made from them, can't get a public share link. BookBandit uses it for recipes from your cookbooks.

## [0.17.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.17.0) - 2026-11-08

Kids can ask for groceries, and a grown-up says yes or no.

- **Requests tab on Shopping:** kids pick groceries in Den Duty (the chore app), and they show up here. Pick which list "Yes" adds to, then answer each one. Yes adds the item with "Asked for by …", no turns it down, and Den Duty shows the kid the answer. Parents get a push when something's asked for.
- For other apps: a home API token can send requests and read the answers (`/api/homes/:homeId/shopping/requests`), but only a signed-in person can answer them. `GET /api/token/home` lets an app link with just the address and a token.

## [0.16.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.16.0) - 2026-11-08

Cooking as a household: prep the week in one go, give the kids a job, and keep the plan in Google Calendar both ways.

- **Prep sessions:** Meal plan → 🔪 Prep session. Gordy turns the week's planned recipes into one batch-prep list that does shared work once (all the onions at once, grains in one pot), says how to store each thing, and lists what to leave for the day. Tick steps off as you go. Needs AI.
- **Little helpers:** every recipe suggests jobs kids can do on it, for ages 3, 5, 8 and 11 and up. It works from the recipe itself, with no AI needed.
- **Two-way Google Calendar sync:** a home manager connects Google Calendar in Settings → Home. Meals become events in a calendar of their own; moving or deleting an event changes the plan, and events added there join it. Needs Google set up (see docs/google-sign-in.md), with the Calendar API turned on.
- **Tonight's ideas are food only:** cocktails and other drinks no longer show up as dinner suggestions on Home.
- **Out of stock card** on Home, next to Running low, linking to a new Out of stock filter on the Pantry page. The Home Assistant summary adds `out_of_stock_count` and `out_of_stock`.

## [0.15.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.15.0) - 2026-11-08

Less waste, more help: photograph the fridge to update the pantry, see what gets thrown out, make recipes your own, and let an AI assistant use your kitchen.

- **Stock-take from photos:** Pantry → Stock-take. Snap the fridge, freezer or a cupboard, check the list, and the pantry updates. Needs AI.
- **Food waste log:** "Thrown out" on any pantry item, and Pantry → History shows what went in the bin this month and roughly what it cost.
- **Make it my way:** save your own version of any recipe, linked to the original. Each shows the other.
- **AI assistants (MCP):** Claude Desktop, Claude Code and other MCP clients can check the pantry, read recipes and the meal plan, and add to the shopping list with a home API token. See docs/mcp.md.
- **Send the list:** share the shopping list to a message, a note or a grocery app, or copy it.
- **Plan my week** leans on what's in season.

## 0.14.0 - shipped in 0.15.0

Open to other apps and other AI: move recipes in and out of Mealie, Tandoor and Paprika, run the AI helpers on your own computer, and see what the AI costs.

- **Import from Mealie, Tandoor and Paprika**, photos included, in Recipes → Import.
- **Export a Paprika file** of every recipe (Settings → Home → Backup). Paprika opens it, and Mealie and Tandoor can import it.
- **Your own AI server:** set `AI_BASE_URL` and `AI_MODEL` to use Ollama, LM Studio, llama.cpp or any OpenAI-compatible server instead of Claude.
- **What the AI costs:** Settings → Server admin shows this month's AI requests and estimated cost by model.
- **Smaller photos:** recipe photos are saved as WebP.
- **Documentation site** at spacegoose02.github.io/Nighttime-Ninja, built from the `docs` folder, with new pages on AI helpers and import and export.
- For contributors: a bundle size budget runs in CI (`npm run budget`).

## 0.13.0 - shipped in 0.15.0

Works for more people: more languages, more countries, bigger text and checked accessibility.

- **Español:** pick a language in Settings → On this device. The main screens are translated, and more languages are easy to add (see CONTRIBUTING).
- **Set up in three steps:** a new home asks where your kitchen is (which sets its currency and measurements), your language, and how you'd like to start.
- **Any currency:** prices, spending and recipe costs show in the home's currency. Change it in Settings → Home.
- **Bigger text and an easy-to-read font** (Atkinson Hyperlegible) in Settings → On this device.
- **High contrast theme.**
- Accessibility is now checked automatically on every change, for every page and every theme. Fixed low-contrast status pills, an unlabeled checkbox and the shopping list tabs for screen readers.

## 0.12.0 - shipped in 0.15.0

Faster everyday use: dinner ideas on Home, one search for everything, and what recipes cost.

- **Tonight on Home:** tonight's planned recipe one tap away, or three ideas you can make now, starting with ones that use up food about to expire. "Tonight" plans it.
- **Search everything (Ctrl+K, or Search in the menu):** pages, recipes, pantry items and settings, plus "add … to the shopping list" and "ask Gordy …".
- **Swipe shopping items** right to check them off, left to remove them (on touch screens).
- **What it costs:** recipes show their cost and cost per serving from what you last paid, and the meal plan shows the week's total.
- **Settings** has a search box and You / Home / Kitchen / Server admin sections.
- **Hide pages** a home doesn't use (Meal Plan, Gordy, Mixologist, Deals, Feed) in Settings → Home.
- On a tablet, a recipe's ingredients stay in view while you scroll the steps.

## 0.11.0 - shipped in 0.15.0

A calmer, more consistent look, a tidier shopping list, and automatic backups.

- **Backups:** the database is copied every night and before every upgrade. Download them in Settings → Server admin.
- **New look for buttons and navigation:** one set of line icons that looks the same on every device. Food keeps its emoji.
- **Shopping list, items first:** list tools, aisle order, print and "put checked items in the pantry" moved into one ⋯ menu. The quick-add box stays at the top as you scroll. Removing an item has Undo, and "1 milk" now reads "milk".
- **Recipe covers:** recipes without a photo get a dish picture and colour of their own, and the recipe page has an Add a photo button.
- **Match my device theme:** Forest in light mode, Midnight in dark mode.
- Checkboxes and toggles follow your theme colour.
- The health check reports the running version.
- For contributors: CONTRIBUTING, Code of Conduct, Security policy, issue and pull request templates, this changelog, and docs split into `docs/`.

## [0.10.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.10.0) - 2026-11-01

Tell the app what kitchen gear you have, pick from many more pantry icons, and Gordy and Rocco now ask before saving a recipe.

## [0.9.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.9.0) - 2026-11-01

Gordy and Rocco can now look things up on the web, and saving recipes from their chats works again on the newest Claude models.

## [0.8.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.8.0) - 2026-10-31

Multiple shopping lists. Keep a Main list for the weekly shop, plus as many others as you like, such as Quick trip or Long term.

## [0.7.2](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.7.2) - 2026-10-31

Going back to a list now puts you right where you were.

## [0.7.1](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.7.1) - 2026-10-31

Bug fixes from a full bug hunt after 0.7.0, plus camera barcode scanning in the Windows app.

## [0.7.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.7.0) - 2026-10-31

The biggest update yet: 23 new kitchen features, a faster and more reliable app that keeps working offline, and a security and quality pass under the hood.

## [0.6.1](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.6.1) - 2026-10-30

## [0.6.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.6.0) - 2026-10-30

## [0.5.1](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.5.1) - 2026-10-30

## [0.5.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.5.0) - 2026-10-26

## [0.4.4](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.4.4) - 2026-10-25

## [0.4.3](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.4.3) - 2026-10-25

## [0.4.2](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.4.2) - 2026-10-25

## [0.4.1](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.4.1) - 2026-10-25

## [0.4.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.4.0) - 2026-10-25

## [0.3.3](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.3.3) - 2026-10-23

## [0.3.2](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.3.2) - 2026-10-23

## [0.3.1](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.3.1) - 2026-10-23

## [0.3.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.3.0) - 2026-10-23

## [0.2.6](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.2.6) - 2026-10-23

## [0.2.5](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.2.5) - 2026-10-18

## [0.2.4](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.2.4) - 2026-10-18

## [0.2.3](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.2.3) - 2026-10-17

## [0.2.2](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.2.2) - 2026-10-17

## [0.2.1](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.2.1) - 2026-10-17

## [0.2.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.2.0) - 2026-10-17

## [0.1.1](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.1.1) - 2026-10-17

## [0.1.0](https://github.com/Spacegoose02/Nighttime-Ninja/releases/tag/v0.1.0) - 2026-10-17
