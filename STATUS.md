# Status

## Works (verified by smoke test against a fresh DATA_DIR)
- `npm run typecheck` and `npm run build` pass.
- Server starts under `tsx`; better-sqlite3 and the Agent SDK import fine; admin bootstrap works.
- `/healthz`, login with cookie jar, `GET /api/me`, auth required (401) without cookie.
- Skills: create, list, delete. Memory: write/read. Schedules: create with `*/10 * * * *` (next run computed), rejects < 5 min cron. Connectors: create http connector, secret header returned masked.
- Starting a chat with a prompt and no API key returns a clear error and does not leave a session behind.
- Web UI is served from `dist/web` by the server.

## Untested
- Any real agent run (no Anthropic key here): streaming deltas, tool cards, approvals, Stop, resume after restart, scheduler firing, unattended denial.
- The UI was smoke-loaded in headless Chromium at mobile width (login, then every route incl. admin; no JS errors besides the expected pre-login 401). Not visually reviewed or interacted with beyond that.
- Docker image build, signup flow, admin screen actions, stdio connectors, API key validation against Anthropic.

## Known issues / notes
- Backend fixes this run: `bashAllowed`/`stdioAllowed` in `/api/me` now strict booleans; `tsx` moved to `dependencies` so `npm start` works after `npm prune --omit=dev` in Docker.
- Security limits: no OS sandbox, no DNS-rebinding/SSRF protection (see README).
- SSE client reconnects replay from event 0 and dedupes by id; long sessions reload their whole history.
- Thinking blocks are truncated to 400 chars in the UI; Bash tool needs the per-user toggle plus admin/ALLOW_BASH_FOR_USERS.

## Kiro provider (added later)
- Implemented: per-user Kiro API key (`ksk_…`, encrypted), provider switch in Settings, `server/kiro.ts` spawning `kiro-cli chat --no-interactive` with `KIRO_API_KEY` and per-user HOME, delta streaming, Stop, follow-ups via transcript.
- Tested ONLY against a stub `kiro-cli` script (key storage, provider switch, event flow, history prompt). **Never run against the real Kiro CLI or a real key.**
- Unverified (kiro.dev was unreachable from the build sandbox): any flags beyond `--no-interactive`, output format/ANSI handling, tool permissions without a TTY (tools needing approval may stall or be denied), exit codes. Use `KIRO_CLI_ARGS` to adjust.
- Security: Kiro's tools are outside AIGUI's path guard and approvals; admin-only unless `ALLOW_KIRO_FOR_USERS=true`. Docker image does not include Kiro CLI.
