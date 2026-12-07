# AIGUI

A self-hosted, multi-user web workspace for Claude agents, inspired by [Kiro Crew](https://github.com/kirodotdev/kirocrew) and [claudecodeui](https://github.com/siteboon/claudecodeui). Log in with a username/password, bring your own Anthropic API key, and chat with an agent that has **connectors** (MCP servers), **skills** (`SKILL.md` files), **long-running background tasks** and **cron schedules**. Web UI only.

Built on the Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`), Express 5, SQLite (better-sqlite3), React + Vite.

## Features (and the Kiro Crew concept they map to)

| Kiro Crew concept | AIGUI |
| --- | --- |
| Persistent sessions | Chats and their full event history are stored in SQLite and streamed over SSE; reopen any session and continue |
| Long tasks with resume | **Tasks** run in the background, survive closing the tab, and are resumed after a server restart |
| Schedules | **Schedules**: cron + timezone, enable toggle, Run now, link to the last run |
| Skills | Per-user `SKILL.md` files (create/edit in the UI) loaded by the agent on demand |
| MCP connectors | **Connectors**: http/sse (and stdio for admins); secrets encrypted at rest and masked in the UI |
| Approvals | Tool calls needing permission show an Allow / Always allow / Deny card |
| Memory | Per-user `CLAUDE.md`, editable under Skills → Memory |

Also: multi-user with admin panel, optional sign-up, per-user model selection, cost tracking per session.

## Quick start

```bash
npm install
npm run build
ADMIN_PASSWORD='choose-a-long-password' npm start   # http://localhost:8080
```

For local plain-HTTP use set `COOKIE_SECURE=false` (production defaults to secure cookies). Development: `npm run dev` (API on :8080, Vite on :5173 with proxy).

Docker:

```bash
cp .env.example .env   # edit ADMIN_PASSWORD, APP_SECRET
docker compose up -d --build
```

Sign in as the admin, open **Settings**, paste your Anthropic API key, then chat.

## Configuration (environment variables)

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` / `HOST` | `8080` / `0.0.0.0` | Listen address |
| `DATA_DIR` | `./data` | SQLite DB, secret key, per-user workspaces |
| `APP_SECRET` | auto-generated in `DATA_DIR/secret.key` | Encrypts API keys & connector secrets, signs sessions. Keep stable |
| `ADMIN_USER` / `ADMIN_PASSWORD` | `admin` / random (printed once) | Bootstrap admin, created only when there are no users |
| `ALLOW_SIGNUP` | `false` | Let anyone create an account |
| `ALLOW_BASH_FOR_USERS` | `false` | Allow non-admins to enable the Bash tool |
| `ALLOW_STDIO_FOR_USERS` | `false` | Allow non-admins to add stdio (local command) connectors |
| `COOKIE_SECURE` | `true` in production | Mark the auth cookie Secure (needs HTTPS) |
| `TRUST_PROXY` | unset | `true` (one proxy) or an Express trust-proxy value, so client IPs come from `X-Forwarded-For` |
| `MAX_RUNS_PER_USER` | `3` | Concurrent agent runs per user |
| `MAX_SCHEDULES_PER_USER` | `20` | Schedules per user |
| `ANTHROPIC_BASE_URL` | unset | Override API endpoint (gateway/proxy) |
| `KIRO_CLI_PATH` | `kiro-cli` | Kiro CLI binary (must be installed on the server) |
| `KIRO_CLI_ARGS` | unset | Extra flags appended after `acp` (whitespace-separated) |
| `ALLOW_KIRO_FOR_USERS` | `false` | Allow non-admins to use the Kiro provider |

## Kiro provider (experimental)

Switch the provider to **Kiro** in Settings and paste a Kiro API key (`ksk_…`). Each run spawns `kiro-cli acp` (Agent Client Protocol, JSON-RPC over stdio) in the user's workspace with `KIRO_API_KEY` set and a per-user `HOME`, so a login stored on the server cannot take precedence over the key. Through ACP the UI gets streaming text and thinking, tool-call cards, interactive approvals (Allow / Always allow / Deny), Stop, plans, session resume (`session/load`) and the user's enabled connectors passed as MCP servers. Requires Kiro CLI installed on the server (not included in the Docker image) and a Kiro plan that allows API keys.

Differences from the Claude provider: plain-text output only (no tool cards or approval prompts), AIGUI connectors/skills/memory are not wired in, follow-ups are sent with the earlier transcript as context, and **Kiro's own tools are not confined by AIGUI's path guard** — so it is admin-only unless `ALLOW_KIRO_FOR_USERS=true`.

## Security

**This application exposes an agent that can act on a server. Read this before deploying.**

- Bash is **admin-only by default** and each user must additionally switch it on; commands still go through approvals.
- File tools (Read/Write/Edit/...) are **confined to the user's own workspace** directory.
- stdio connectors (arbitrary local commands) are **admin-only** unless `ALLOW_STDIO_FOR_USERS=true`. Non-admin http/sse connectors must use https and may not point at private/local hostnames.
- API keys and connector secrets are encrypted at rest (AES, key derived from `APP_SECRET`); secrets are never returned to the browser.
- Unattended runs (tasks, schedules) auto-deny anything not already allowed.
- Login is throttled, cookies are HttpOnly/SameSite, state-changing requests have an Origin check.
- Run it in Docker (non-root user, data volume) behind an **HTTPS reverse proxy** (set `COOKIE_SECURE=true`, `TRUST_PROXY=true`).

**Limits:** there is **no OS-level sandbox** — path confinement is enforced by the application, and an admin who enables Bash or stdio connectors effectively has shell access to the host/container. The private-host filter for connector URLs checks hostnames only, so there is **no protection against DNS rebinding / SSRF** via a hostname that resolves to an internal address. Treat every user you create as trusted to that degree.

## Roadmap

- Kiro provider: structured events via ACP (`kiro-cli acp`), tool cards/approvals, connectors, session resume
- Webhook triggers and heartbeats
- Subagent UI
- File browser for the per-user workspace

See [STATUS.md](STATUS.md) for current verification status.
