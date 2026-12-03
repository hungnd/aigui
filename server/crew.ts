import fs from 'node:fs'
import path from 'node:path'
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { db, now } from './db.js'
import { createSchedule } from './schedules.js'
import { userWorkspace } from './workspace.js'
import { startRun } from './runner.js'

const ok = (t: string) => ({ content: [{ type: 'text' as const, text: t }] })
const fail = (e: any) => ({ content: [{ type: 'text' as const, text: `Error: ${e?.message || e}` }], isError: true })

/** In-process MCP server giving the agent gateway-level powers (schedules, background tasks, memory). */
export function buildCrewServer(userId: number, sessionId: number) {
  return createSdkMcpServer({
    name: 'crew',
    version: '1.0.0',
    tools: [
      tool(
        'schedule_create',
        'Create a recurring job. The prompt runs as an unattended agent session on the cron schedule (min interval 5 minutes).',
        { name: z.string(), cron: z.string().describe('5-field cron, e.g. "0 9 * * 1-5"'), prompt: z.string(), timezone: z.string().optional().describe('IANA tz, default UTC') },
        async (a) => {
          try { return ok(`Schedule created with id ${createSchedule(userId, { name: a.name, cron: a.cron, tz: a.timezone, prompt: a.prompt })}`) } catch (e) { return fail(e) }
        },
      ),
      tool('schedule_list', 'List the user\'s schedules.', {}, async () => {
        const rows = db.prepare('SELECT id,name,cron,tz,enabled,next_run_at FROM schedules WHERE user_id=?').all(userId)
        return ok(JSON.stringify(rows, null, 2))
      }),
      tool('schedule_delete', 'Delete a schedule by id.', { id: z.number() }, async (a) => {
        const r = db.prepare('DELETE FROM schedules WHERE id=? AND user_id=?').run(a.id, userId)
        return ok(r.changes ? 'Deleted' : 'Not found')
      }),
      tool(
        'task_start',
        'Start a long-running background task as a separate, unattended agent session. Returns immediately; the user can follow progress in the Tasks tab.',
        { title: z.string(), prompt: z.string().describe('Complete, self-contained task specification including success criteria') },
        async (a) => {
          try {
            const info = db
              .prepare("INSERT INTO sessions(user_id,kind,title,status,created_at,updated_at) VALUES (?, 'task', ?, 'idle', ?, ?)")
              .run(userId, a.title.slice(0, 120), now(), now())
            const id = Number(info.lastInsertRowid)
            startRun({ userId, sessionId: id, prompt: a.prompt })
            return ok(`Background task started (session ${id}), spawned from session ${sessionId}.`)
          } catch (e) { return fail(e) }
        },
      ),
      tool('memory_append', 'Append a durable note to the user\'s memory file (CLAUDE.md).', { note: z.string() }, async (a) => {
        try {
          fs.appendFileSync(path.join(userWorkspace(userId), 'CLAUDE.md'), `\n- ${a.note.replace(/\n+/g, ' ').slice(0, 500)} _(${new Date().toISOString().slice(0, 10)})_`)
          return ok('Saved to memory')
        } catch (e) { return fail(e) }
      }),
    ],
  })
}
