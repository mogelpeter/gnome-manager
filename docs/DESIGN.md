# Design

**Goal.** One self-hosted bot that replaces Redbot, a Wick-like security bot, a ticket bot and Embed Generator, run from a web panel.

**Stack.** TypeScript, discord.js, Fastify, `node:sqlite`, React. TypeScript shares types and tooling between bot and panel, and discord.js covers new Discord features early. The bot is bound by network and rate limits, not CPU, so a faster language would gain nothing.

**Shape.** One process. `src/modules/*` hold the features (commands, components, event handlers), `src/api/panel.ts` serves the panel, `src/api/messages.ts` belongs to the message editor in `web/src/editor`. Live updates go over server-sent events.

**Data.** `bot.db` in the data folder. `settings` = one zod-checked JSON per module, `docs` = small JSON documents by kind, plus `cases`, `levels`, `stats`, `events` (the log, with details as JSON), `messages` (copies for the log, only when switched on), `entries` (giveaways) and `votes` (suggestions).

**Access.** `src/api/auth.ts`, two ways to run it, chosen in the setup:
- `local`: no login. Whoever is in the home network is `HOME_USER` and may do everything. Visitors from elsewhere are refused.
- `public` (switched off by `PUBLIC_MODE` in `src/config.ts` until there is a domain and a server; the branch `public-mode` has it on): login with Discord, only for people on the list in `config.json`. Everybody on it can manage the server, only the owner changes the list.
- Closed by default: `src/api/server.ts` looks at the matched route, and a route without `open: true` needs a login (or the home network). A new route is therefore safe without doing anything.
- Sessions are random cookies (HttpOnly, SameSite, Secure with https), stored as a hash, 7 days without use or 30 days at most. The Discord login uses state, PKCE and one-time codes, and the access is given back right after reading the name.
- Around it: Host and Origin checks, a content security policy without inline scripts, limits for tries, and the address of the visitor. `local` answers only private addresses (`PANEL_ALLOW`), `public` only the reverse proxy that was used during the setup, and only with https.
- All SQL uses parameters, all input is checked with zod or used as text.

**Setup.** Without a finished `config.json` in the data folder the panel shows only the setup. It needs the code from the log, so nobody else can take the bot over. It asks for the token (not when `DISCORD_TOKEN` is set) and for local or public. Local is finished there. Public also asks for the client secret, and everything is saved only after the first login worked: whoever did that is the owner. It recognizes a web server (what answers on port 80, running programs, folders in `/etc`, headers of a proxy) and writes the settings for it, but never changes them itself. The access page can start the setup again with a new code, the bot keeps running meanwhile and it can be called off. A token that stops working leads to the setup again, only for the token. A broken `config.json` stops the bot instead of opening the setup.

**Languages.** English is the source and the key: `tr('Save')`, `tr('1 role||{0} roles', n)`, `parts()` for sentences with elements in them. `web/src/lang/<code>.json` holds the rest, `said.json` lists the server's sentences that the panel translates on arrival (`say()`). The language is a matter of the browser: chosen in the panel, else the browser's own. Not translated: what the bot writes in Discord, and what the log has recorded.

**Decisions**
- Modules that act on their own (AutoMod, security, tickets, welcome, levels, Discord logs) start switched off.
- Restore only adds what is missing. It never deletes.
- Slash commands are bulk-overwritten at start, so nothing from earlier bots on this token survives.
- The bot answers with embeds everywhere, through `card()`. Only what somebody wrote in the editor is sent as it is.
- The message editor is our own since 0.7.0. `web/src/editor/model.ts` knows the messages (checks, blocks and back, plans) and has no React in it. It stores what the earlier editor stored, so old messages still open, and it keeps parts it does not know. A message can be passed on inside the panel by a link (7 days) or as a file.
- What a button does is stored beside the message, by its ID. Replies of the bot can have buttons as well: `keepSets` stores those too, and forgets the ones only one person sees after a week. A window with questions (action 20) can only be the very first answer, so `runActions` looks at the conditions before it without answering.
- The message editor leaves out on purpose: public pages for embed links (the panel is only reachable at home) and an AI assistant (needs a paid service).
- Everything with a right-click menu (`web/src/menu.tsx`) also has the same entries behind a visible button, for phones and keyboards.

**Features taken from other bots** (looked at in December 2026)
- Quark Logger: one switch and channel per kind of event, exceptions, kept messages and files, search, invites. It only works hosted, the rest of its features (tickets, AutoMod, backups) are already here.
- Giveaway Boat, GiveawayBot, discord-giveaways: buttons, requirements, extra entries, pause, drawing again, repeated and first-come giveaways, time to claim. No library is used: they work with reactions or are not meant for self-hosting.
- Zeppelin, YAGPDB, Carl-bot: starboard, reminders. Suggestions and birthdays round it off. Left out on purpose: music, feeds, economy.

**Operations.** Docker or Node.js, see the README. Files for one particular server belong into `deploy/`, which git ignores. A token in `DISCORD_TOKEN` is used unless `config.json` has one.
