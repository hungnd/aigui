import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from './config.js'

export const userHome = (uid: number) => path.join(DATA_DIR, 'users', String(uid), 'home')
export const userWorkspace = (uid: number) => path.join(DATA_DIR, 'users', String(uid), 'workspace')
export const skillsDir = (uid: number) => path.join(userWorkspace(uid), '.claude', 'skills')

export function ensureWorkspace(uid: number) {
  fs.mkdirSync(userHome(uid), { recursive: true, mode: 0o700 })
  fs.mkdirSync(skillsDir(uid), { recursive: true })
  const mem = path.join(userWorkspace(uid), 'CLAUDE.md')
  if (!fs.existsSync(mem))
    fs.writeFileSync(mem, '# Memory\n\nDurable notes about this user and their work. The agent reads this file at the start of every session and may append lessons here.\n')
  return userWorkspace(uid)
}

/** True if `p` (absolute or relative to the workspace) stays inside the workspace. Resolves symlinks. */
export function insideWorkspace(uid: number, p: string): boolean {
  const root = fs.realpathSync(userWorkspace(uid))
  const abs = path.resolve(root, p)
  let real = abs
  // Resolve the deepest existing ancestor so symlinks cannot escape.
  let probe = abs
  const tail: string[] = []
  while (!fs.existsSync(probe) && probe !== path.dirname(probe)) {
    tail.unshift(path.basename(probe))
    probe = path.dirname(probe)
  }
  try {
    real = path.join(fs.realpathSync(probe), ...tail)
  } catch {
    return false
  }
  return real === root || real.startsWith(root + path.sep)
}
