<p align="center">
  <img src="docs/logo.svg" alt="" width="96" height="96">
</p>

<h1 align="center">Hourglass</h1>

<p align="center">
  A small local time tracker. Track time against tickets, aggregate it, and expose it over MCP so Claude can post worklogs to Notion.
</p>

## Screenshots

The week calendar: drag to create, move and resize entries, edit them in the side panel, and run a timer from the top bar. Locked entries are already posted to Notion.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/calendar-dark.png">
  <img src="docs/screenshots/calendar-light.png" alt="Week calendar with time entries, a running timer and the edit panel open">
</picture>

The logs: filter entries, select them, and see them aggregated per ticket per day, rounded up, before marking them as posted.

<img src="docs/screenshots/logs.png" alt="Logs view with unposted entries selected and the aggregate panel">

## Layout

```
server/   Express 5 API + MCP, SQLite (better-sqlite3), SQL migrations in server/migrations
web/      SolidJS 2 + Vite frontend
data/     SQLite volume (gitignored)
```

## Development

```bash
npm install
npm run dev        # API on :4500 (tsx watch) + Vite on :5173 (proxies /api and /mcp)
npm test           # server tests (vitest)
npm run typecheck
```

Locally the database is `data/hourglass.db`. Set `DATABASE_PATH` to change it. Migrations run when the server starts.

## Time zone

Days, weeks and the per-day rounding use one display time zone: the server's, set with the standard `TZ` variable. The browser asks the server for it, so the calendar shows that zone wherever you open it. In development the server uses your system zone.

For Docker, the default is UTC. Set your zone in a `.env` file next to `docker-compose.yml` (it is gitignored):

```bash
echo "TZ=Europe/Berlin" > .env
docker compose up -d
```

## Docker

```bash
docker compose up -d --build
```

The app is at http://127.0.0.1:4500, and the health check is at `/api/health`. The port binds to 127.0.0.1 only, and the database is stored in `./data`.

With Docker Desktop on Linux, add the project folder under Settings → Resources → File Sharing, or the `./data` bind mount is refused.

## Backups

```bash
scripts/backup.sh
```

This writes a consistent copy of the running container's database to `data/backups/hourglass-<UTC time>.db` and keeps the newest 14 (set `BACKUP_KEEP` to change this). The copy is safe while the app is in use. Each backup is a single SQLite file. Outside Docker, run `npm run backup` instead.

To restore a backup:

```bash
docker compose stop
cp data/backups/hourglass-<UTC time>.db data/hourglass.db
rm -f data/hourglass.db-wal data/hourglass.db-shm
docker compose start
```

## MCP

The MCP endpoint is `http://127.0.0.1:4500/mcp` (Streamable HTTP, stateless). To add it to Claude Code:

```bash
claude mcp add --transport http hourglass http://127.0.0.1:4500/mcp
```

Tools: `list_tickets`, `list_entries`, `aggregate`, `mark_posted`, `start_timer`, `stop_timer`.

The server's instructions tell Claude how to post worklogs to Notion. The posting part is editable under **Settings → Notion posting instructions**: name your worklog database there and map each field to its Notion property. The default describes a generic flow. Claude needs a Notion connector to create the pages; Hourglass itself never contacts Notion.

There is no authentication. The server accepts only the Host names `localhost`, `127.0.0.1` and `[::1]`, which protects against DNS rebinding. To use another name, set `ALLOWED_HOSTS` (comma-separated).

## License

[MIT](LICENSE)
