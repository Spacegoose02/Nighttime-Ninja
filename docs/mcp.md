---
title: AI assistants (MCP)
nav_order: 8
---

# Use your kitchen from an AI assistant

Nighttime Ninja is a [Model Context Protocol](https://modelcontextprotocol.io) server, so an AI assistant such as Claude Desktop or Claude Code can look in your pantry, read your recipes and meal plan, and add things to your shopping list. Ask "what can I make tonight with what's in the fridge?" or "put everything for Thursday's dinner on the list".

## Set it up

1. In Nighttime Ninja, open **Settings → Connections** and make a token. Copy it; it's shown once.
2. Add a server to your assistant with this address and the token as a Bearer header:

   - Address: `https://your-kitchen.example.com/api/mcp`
   - Header: `Authorization: Bearer nnk_…`

   For Claude Code:

   ```bash
   claude mcp add --transport http nighttime-ninja https://your-kitchen.example.com/api/mcp --header "Authorization: Bearer nnk_your_token"
   ```

   For Claude Desktop, use `mcp-remote` in `claude_desktop_config.json` (Settings → Developer → Edit Config):

   ```json
   {
     "mcpServers": {
       "nighttime-ninja": {
         "command": "npx",
         "args": ["-y", "mcp-remote", "https://your-kitchen.example.com/api/mcp", "--header", "Authorization: Bearer nnk_your_token"]
       }
     }
   }
   ```

   For claude.ai, add it as a custom connector and put the token in **Request headers**. Claude only shows that section to
   [some organizations for now](https://claude.com/docs/connectors/building/authentication.md#static-credentials-in-request-headers);
   if you don't see it, use Claude Code or Claude Desktop as above.

A token reaches one home and acts as a member: it can't change settings or members, and can be revoked in the same place.
Tick **Read only** when you make it and the assistant can look at everything but change nothing.

## What it can do

| Tool | Does |
| --- | --- |
| `list_pantry` | What's in the pantry, fridge and freezer, with amounts, expiry dates and what's running low |
| `pantry_alerts` | What's expired or expiring in the next few days, and what's running low |
| `what_can_i_make` | Recipes from your book you can make with what you have, or with a thing or two to buy |
| `search_recipes` | Finds recipes by title, tag, collection or ingredient, with what's missing for each |
| `get_recipe` | One recipe in full, each ingredient marked have, low or missing |
| `get_meal_plan` | What's planned for the coming days |
| `get_shopping_list` | Everything still to buy, on one list or all of them |
| `add_to_shopping_list` | Adds lines like "2 lb chicken thighs" to the list you name (Main if you don't) |
| `check_off_shopping_items` | Ticks things off as bought and puts them in the pantry |
| `update_pantry` | Adds to or uses up pantry amounts ("-2 cups flour" comes out of a pound count) |
| `mark_running_low` | Flags things that are nearly out |
| `plan_meal` | Puts a recipe or any meal on the plan |
| `cook_recipe` | "I cooked this": takes the ingredients out of the pantry and ticks off the planned meal |
| `import_recipe` | Saves a recipe from a web page or pasted text |

A read-only token only gets the first seven. Changes show up on every open screen right away, the same as changes made
in the app, and things an assistant adds to the shopping list send the usual "added to the list" notification, named
after the token.
