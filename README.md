# gnome-manager

**One self-hosted Discord bot with one web panel, instead of six bots with six dashboards.**

[![License: PolyForm Strict](https://img.shields.io/badge/license-PolyForm%20Strict-718096?style=flat-square)](LICENSE.md)
[![Platform](https://img.shields.io/badge/platform-Docker%20%7C%20Linux%20%7C%20Windows-4a5568?style=flat-square)](#installation)
[![Status](https://img.shields.io/badge/status-stable-b7791f?style=flat-square)](#)
[![Written in](https://img.shields.io/badge/written%20in-TypeScript-b7791f?style=flat-square)](#development)
[![Last commit](https://img.shields.io/github/last-commit/mogelpeter/gnome-manager?style=flat-square&color=718096)](https://github.com/mogelpeter/gnome-manager/commits/main)
[![Discord](https://img.shields.io/badge/Discord-join%20the%20server-5865F2?style=flat-square&logo=discord&logoColor=white)](https://discord.gg/Vb48qwrg9B)
[![Discord user](https://img.shields.io/badge/Discord-%40mogelpeter-5865F2?style=flat-square&logo=discord&logoColor=white)](https://discord.gg/Vb48qwrg9B)

[Features](#features) | [Commands](#commands) | [Installation](#installation) | [Configuration](#configuration) | [Troubleshooting](#troubleshooting) | [License](#license)

![Overview of the panel](docs/images/overview.png)

gnome-manager runs on your own computer or server. You set everything up in the browser, in one of 14 languages, and your data stays with you. Whatever acts on its own, such as AutoMod or the protection, stays off until you switch it on.

## Features

### Server

- **Overview:** members, messages, voice time and the latest events
- **Channels:** sort by dragging, edit permissions, and see who is in voice chat. People can be dragged into another voice channel
- **Roles, members, emojis, server settings:** edited in the panel, with right-click menus
- **Several servers:** one bot can look after more than one, a list at the top left switches between them

### Messages

![Message editor with preview](docs/images/editor.png)

- **Editor with live preview:** text, up to 10 embeds, files, polls, buttons and select menus, or messages made of blocks with pictures, galleries, fold-out sections and three-dot menus
- **Buttons that do something:** answer, give or take roles, send another message, ask questions in a window and post the answers in a channel. Conditions decide who gets what
- **Eight templates:** rules, welcome, news, changes, event, choose roles, questions and answers, application
- **Send as** the bot or through a webhook, load messages that were already sent and change them
- **Planned messages:** once or repeated, shown as a list or a calendar
- **Sticky messages** that always stay at the bottom of a channel
- **Button roles** and **custom commands** with placeholders
- **Tools:** coloured text, dates in everyone's own time zone, look up IDs and webhooks
- Suggestions while typing `@`, `#` and `:`, undo, drafts, links to a message, export and import

### Community

- **AutoRooms:** whoever joins a certain voice channel gets a room of their own and controls it with buttons
- **Tickets:** categories, questions before opening, claiming, priorities, opening hours, text snippets, reminders, ratings and an archive with transcripts
- **Giveaways:** requirements, extra entries for roles, first come first served, repeating, pause, drawing again, and a time limit for claiming the prize
- **Welcome:** messages for joining and leaving, a direct message and automatic roles
- **Levels:** points for messages and voice chat, roles as a reward, leaderboard
- **Starboard, suggestions with votes, birthdays, reminders**

### Security

- **Protection:** stops people who delete many channels or roles or ban many members, and restores what was deleted
- **Raids:** reacts to many people joining at once and can lock the server
- **Verification** by button or picture code, and rules for new accounts
- **Quarantine, lockdown and snapshots** of roles and channels. Restoring only adds what is missing, it never deletes
- **AutoMod:** invites, links, words, mentions, capital letters and spam
- **Moderation:** cases for every warning, timeout, kick and ban, with automatic steps after several warnings

### Log

![Log with search](docs/images/log.png)

- Messages, members, voice, moderation, server and security, each with its own switch and channel
- Search in the panel, download, exceptions for channels, roles and people
- Keep copies of messages and files for up to 30 days, if you want that
- Shows who invited whom

## Commands

| Command | What it does |
|---|---|
| `/ban` `/unban` `/kick` `/timeout` `/untimeout` `/warn` | punish or forgive, each as a case |
| `/cases` | cases of a person |
| `/purge` `/slowmode` | delete messages, slow a channel down |
| `/lockdown` `/quarantine` | lock the server, isolate a person |
| `/ticket` | open, close, claim, move, rename and more. Also with a right-click on a message |
| `/autoroom` | manage your own voice room |
| `/giveaway` | start, end, draw again, pause, resume, delete, list |
| `/suggest` `/suggestion` | make a suggestion, answer one |
| `/birthday` `/remind` | save your birthday, get a reminder |
| `/rank` `/leaderboard` `/invites` | levels and invites |
| `/roll` | random number |

Your own commands are added in the panel under **Messages**.

## Installation

### 1. Create the bot

1. Create an application in the [Discord Developer Portal](https://discord.com/developers/applications).
2. Under **Bot**, copy the token and switch on the intents **Presence**, **Server Members** and **Message Content**.
3. Invite the bot with the scopes `bot` and `applications.commands` and the permission **Administrator**, then move its role to the top of the list. It cannot manage anyone above it.

### 2. Start it

**Docker**

```sh
git clone https://github.com/mogelpeter/gnome-manager.git
cd gnome-manager
docker compose up -d --build
docker compose logs
```

The panel can then only be opened on the same computer. For other devices in your home network start it with `PANEL_BIND=0.0.0.0 docker compose up -d --build`. Do not do that on a rented server.

**Linux or Windows**, with [Node.js](https://nodejs.org) 22.13 or newer

```sh
git clone https://github.com/mogelpeter/gnome-manager.git
cd gnome-manager
npm ci
npm run build
npm start
```

### 3. Set it up

Open `http://localhost:8080`, or the address of the computer it runs on. Enter the code from the output, then the token. That is all.

On a rented server open the panel through a tunnel: `ssh -L 8080:localhost:8080 <server>`.

> [!IMPORTANT]
> The panel has no login and answers only addresses of private networks. Everyone in your network can use it, so do not make it reachable from the internet. A login with Discord is in the code but still switched off.

## Configuration

The panel holds all settings of the bot. These optional variables are for the program itself:

| Variable | Default | Meaning |
|---|---|---|
| `DATA_DIR` | `data` | folder for `bot.db` and `config.json`, only without Docker |
| `PANEL_HOST`, `PANEL_PORT` | `0.0.0.0`, `8080` | where the panel listens, only without Docker |
| `PANEL_BIND` | `127.0.0.1` | where the panel listens, only with Docker |
| `PANEL_ALLOW` | private networks | who can open it, as networks with commas |
| `PANEL_NAMES` | `localhost` | further names of the panel in your network, with commas |
| `DISCORD_TOKEN` | | token, if the setup should not store it |

With Docker, write them into a file named `.env` next to `compose.yaml`, one per line, for example `PANEL_NAMES=localhost,nas`.

`config.json` contains the token. Never pass it on. For a backup, stop the bot and copy the data folder. With Docker it is the volume `data`.

## Updating

| Docker | Node.js |
|---|---|
| `git pull && docker compose up -d --build` | `git pull && npm ci && npm run build && npm start` |

Settings and data are kept. Open tabs of the panel offer to reload.

## Troubleshooting

| Problem | Solution |
|---|---|
| The panel refuses the connection from another device | With Docker set `PANEL_BIND=0.0.0.0`, and check the firewall of the computer |
| The panel does not accept the name in the address | Add the name to `PANEL_NAMES`, or use the IP address |
| The bot does not start and mentions intents | Switch on the three intents in the Developer Portal |
| The bot cannot change a role or a person | Move its role further up in the server settings |
| The token was changed | Start the bot again, the panel then asks for the new one |

## Development

| Command | Purpose |
|---|---|
| `npm run check` | type check, tests and build |
| `npm run preview` | panel with a made-up server on `http://localhost:8099`, nothing reaches Discord |

Built with discord.js, Fastify, SQLite and React in a single process. [docs/DESIGN.md](docs/DESIGN.md) explains how it fits together, [docs/LESSONS.md](docs/LESSONS.md) what went wrong on the way.

## License

Copyright 2026 mogelpeter. [PolyForm Strict 1.0.0](LICENSE.md): the code is open to read, but it is not open source.

| Allowed | Not allowed without permission |
|---|---|
| run it for yourself, your community or a noncommercial organization | use it commercially |
| read the code and learn from it | pass it on, publish it again or sell it |
| | change it or build something new from it |

This table is only a summary, the text of the license counts. If you want to do more, ask on [Discord](https://discord.gg/Vb48qwrg9B).

The packages it uses keep their own licenses. The build collects them in `dist/web/licences.txt` and stops if one does not fit. Not affiliated with Discord.
