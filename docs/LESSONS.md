# Lessons

Read before changing something here. Rules for this file: one line per lesson, `cause -> what to do`. Add a line when something cost time. When it passes 60 lines, merge related lines; never drop a fact unless a newer line replaces it.

## Discord
- Renaming a channel is limited to 2 per 10 minutes and the call then hangs -> the API answers after 8 s and lets the rename finish later.
- Moving a channel with `setPositions` can sync permissions with the new category -> always send `lockPermissions: false`.
- Member names are untrusted text -> `baseVars` defuses pings in them; do not build variables from names anywhere else.
- Nobody whose top role is above the bot's can be stopped -> the panel warns; the bot role belongs at the top.
- An allow on any role or on the person beats the quarantine role's deny -> roles are taken back by a watcher and personal permissions are parked; anything new that grants access must respect the `quarantine` document. It beats the lockdown deny for @everyone as well: lockdown takes those out and restores them.
- Compare link hosts with `new URL`, never by regex: `https://good.com@evil.com` opens evil.com.
- `roles.add([..])` with a list writes back the cached role list -> use `changeRoles`, one request per role.
- discord.js ignores the raw key `allowed_mentions` -> pass `allowedMentions`; raw REST calls need the snake case key.
- Actions made through the bot name the bot in the audit log -> `countAction` counts them for the moderator behind the command.
- Channels the bot deletes itself go into `expected` first, or the security module treats them as damage.
- After an `await`, a document may be gone or edited -> `db.patch`, never `put` an old copy back.
- Attachment addresses expire within a day -> ticket files are stored in the `files` table.
- A message the bot keeps up to date (tickets, verification, button roles) goes through `place`/`publishAt`: edit in place, send a new one only for error 10003/10008 or another channel. Any other error must not send a second message.
- A ticket panel could be sent while tickets were off -> the first `publishAt` switches the module on, later edits leave the switch alone.
- One setting that a new version rejects must not reset the rest -> `SettingsStore` drops only that value and keeps the original as `settings_backup`.
- People who joined while the bot was off never cause an event -> `Arrivals` replays them on start and after a lost connection (at most 24 h).
- During an outage a server is in the cache without channels -> check `g.available` before treating anything as deleted.
- In `init`, register listeners first and do slow catch-up work after that, not awaited: commands only answer once every `init` is done.
- discord.js labels every uploaded avatar as JPEG, and Discord then drops the transparency (black blocks around the picture) -> pass a `data:image/png;base64,` address. Every webhook has its own avatar; `hook` keeps it equal to the bot's. Messages from the editor belong to that webhook, so `i.message.edit` fails for them (50005) -> `i.webhook.editMessage`.
- A press on a button can open a window or update its message, not both -> save first, `showModal`, then `i.message.edit`. People may close the window, so nothing important may depend on it (ticket rating).
- Another token means another bot account: it cannot edit the old messages (error 50005) and their buttons lead nowhere -> `adopt` sends everything with buttons again. A new kind of message with buttons has to be added there. The new account's role starts at the very bottom, move it to the top.
- When a message is replaced, store the new address before deleting the old one, or `messageDelete` takes it for a decision made in Discord (it cancelled giveaways).
- Discord reports who deleted a message only through the audit log, a moment later, and adds repeated deletions to the old entry without an event -> `deleted by` is shown only when it is certain.
- Role, nickname, mute and timeout changes are logged from the audit log, not from `guildMemberUpdate`: only there it says who did it.
- Tickets promise not to store texts while transcripts are off -> anything that keeps messages must ask `secret` in `logs.ts`.
- The starboard could show messages from private channels to everyone -> `mayShow` compares who can see both channels.

## Panel
- An element inside an open `<dialog>` is the only thing that can be reached -> menus are put into the topmost open window, not into `body`. While a menu is being placed it is `opacity: 0`, because something with `visibility: hidden` cannot take the keyboard. React hands `cancel` and `paste` on from an inner window to everything around it -> look at `e.target`.
- Undo across two different messages must bring back what the text belongs to as well, or the next save overwrites the wrong one -> `Step.link` in `editor.tsx`.
- `.partial()` of a zod field with `.default()` still fills in the default, so a missing value overwrites the stored one -> an own schema without defaults for changes.
- Discord does not list files that an embed shows among the attachments of a message -> say nothing about files when none changed, else send the hidden ones along.
- Class names are global: `.app` for a badge painted the whole page -> look for a name in `style.css` before using it.
- Changing a message with a `keep` list removes every file that is not in it -> the editor keeps the list in its draft and takes it from Discord's answer after sending.
- Discord cannot load pictures from the panel, it is only reachable at home -> never put panel addresses into messages.
- Browsers allow 6 connections per host and each tab holds one for live updates -> more than 6 open tabs hang. Test pages one after another.
- Browsers keep a page that was left for the back button, with its live connection: after six page loads nothing loaded any more -> `lib.tsx` closes it on `pagehide`.
- An address can be spelled in many ways (`/%70/guilds` is `/p/guilds`) -> decide about access by `req.routeOptions.url`, never by the text of `req.url`.
- Cookies belong to one host name -> the login always starts at the address in `config.json`, during the setup with a one-time ticket.
- `x in schemas` is true for `constructor` -> `Object.hasOwn` for names that come from outside.
- Behind a proxy every visitor has the address of the proxy -> `local` also refuses foreign addresses in X-Forwarded-For, and the setup saves only when the current request would pass the rules it is about to turn on.
- Tests and the preview run in `local` mode through `test/login.ts`, login tests with `PUBLIC`. Only `local` works without a login, and it refuses everyone outside of private networks.
- A text that is cut into pieces cannot be translated -> one `tr()` per whole sentence, `parts()` for links in it. `test/i18n.test.ts` fails when a language lacks a text, also for new `UserError`s of the API.
- emoji-mart needs its complete language file, partial texts crash it.
- `margin: 0 0 20px` on something that stands directly in `main` beats the `margin-inline: auto` that centers it, seen only on wide windows -> `margin-block` there, and look at 1900 px as well.

## Tooling
- Errors of discord.js contain the address of the request, and so the key of a webhook -> `trouble()` for the log.
- `npm run preview` never ends -> start it in the background. vitest also finds tests in copies of the repo (worktrees) -> it runs with `--dir test`. `web/src/lib.tsx` needs a browser -> what tests use stays in files without it (`editor/model.ts`, `tidy.ts`).
- `node` before 22.18 cannot run `.ts` files -> bundle with esbuild first (`npm run preview`).
- `test/fake.ts` uses real discord.js objects with recorded REST calls -> prefer it over trying things on the live server.
- The AutoRoom panel offers only what would change something (no button for the current access type, claim only while the owner is away). Everything that changes a room must end in `refreshPanel`.
- During the setup `req.ip` may be a visitor from the internet, because a known proxy is still trusted -> check the peer of the socket there, and test the setup from a public panel as well.
- `os.networkInterfaces()` throws in a systemd service without `AF_NETLINK` -> the service allows it, and the code survives without.
