import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { runBackup, type BackupFile } from './run-backup'
import { BACKUP_TABLES, SKIPPED_TABLES } from './tables'

type Row = Record<string, unknown>
const NOW = new Date('2026-12-23T06:00:00Z')

let dir: string
let tables: Record<string, Row[]>
let failing: string | null
/** bucket → path → content */
let media: Record<string, Record<string, string>>
let downloads: string[]

function fakeDb(): SupabaseClient {
  return {
    auth: {
      admin: {
        listUsers: async () => ({
          data: { users: [{ id: 'u1', email: 'dono@teste', phone: 'x' }] },
          error: null,
        }),
      },
    },
    from(table: string) {
      let after: string | null = null
      let max = Infinity
      const q = {
        select: () => q,
        order: () => q,
        limit: (n: number) => ((max = n), q),
        gt: (_c: string, v: string) => ((after = v), q),
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve(
            table === failing
              ? { data: null, error: { message: 'timeout' } }
              : {
                  data: (tables[table] ?? [])
                    .filter((r) => after === null || (r.id as string) > after)
                    .slice(0, max),
                  error: null,
                },
          ).then(resolve),
      }
      return q
    },
    storage: {
      from: (bucket: string) => ({
        list: async (prefix: string) => {
          const names = new Map<string, string | null>()
          for (const p of Object.keys(media[bucket] ?? {})) {
            if (prefix && !p.startsWith(`${prefix}/`)) continue
            const rest = prefix ? p.slice(prefix.length + 1) : p
            const [head, ...tail] = rest.split('/')
            names.set(head, tail.length ? null : 'object-id')
          }
          return { data: [...names].map(([name, id]) => ({ name, id })), error: null }
        },
        download: async (p: string) => {
          downloads.push(p)
          return { data: new Blob([media[bucket][p]]), error: null }
        },
      }),
    },
  } as unknown as SupabaseClient
}

const readCopy = async (name = 'dados-2026-12-23.json.gz') =>
  JSON.parse(gunzipSync(await readFile(path.join(dir, name))).toString()) as BackupFile

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'crm-backup-'))
  tables = { accounts: [{ id: 'a1' }] }
  failing = null
  media = {}
  downloads = []
})
afterEach(() => rm(dir, { recursive: true, force: true }))

describe('runBackup', () => {
  it('copies every row of a table larger than one page, once', async () => {
    tables.messages = Array.from({ length: 2500 }, (_, i) => ({
      id: String(i).padStart(5, '0'),
      content_text: `olá ${i}`,
    }))
    const result = await runBackup(fakeDb(), NOW, dir)
    const copy = await readCopy()
    expect(copy.tables.messages).toEqual(tables.messages)
    expect(copy.users).toEqual([{ id: 'u1', email: 'dono@teste' }])
    expect(Object.keys(copy.tables)).toEqual(Object.keys(BACKUP_TABLES))
    expect(result).toMatchObject({ file: 'dados-2026-12-23.json.gz', rows: 2501 })
  })

  it('is readable only by the server account', async () => {
    await runBackup(fakeDb(), NOW, dir)
    const { mode } = await stat(path.join(dir, 'dados-2026-12-23.json.gz'))
    expect(mode & 0o777).toBe(0o600)
  })

  it('fails and leaves the previous copy alone when a table cannot be read', async () => {
    await runBackup(fakeDb(), NOW, dir)
    tables.accounts.push({ id: 'a2' })
    failing = 'messages'
    await expect(runBackup(fakeDb(), NOW, dir)).rejects.toThrow('messages: timeout')
    expect((await readCopy()).tables.accounts).toHaveLength(1)
  })

  it('refuses to save an empty read', async () => {
    tables = {}
    await expect(runBackup(fakeDb(), NOW, dir)).rejects.toThrow('vazia')
    expect(await readdir(dir)).toEqual([])
  })

  it('keeps the 30 newest copies and touches nothing else', async () => {
    for (let d = 1; d <= 31; d++) {
      await writeFile(path.join(dir, `dados-2026-10-${String(d).padStart(2, '0')}.json.gz`), '')
    }
    await writeFile(path.join(dir, 'anotacoes.txt'), '')
    await runBackup(fakeDb(), NOW, dir)
    const files = (await readdir(dir)).sort()
    expect(files).toHaveLength(31)
    expect(files).toContain('anotacoes.txt')
    expect(files).toContain('dados-2026-12-23.json.gz')
    expect(files).not.toContain('dados-2026-10-02.json.gz')
    expect(files).toContain('dados-2026-10-03.json.gz')
  })

  it('copies media from subfolders once and never outside the folder', async () => {
    media = {
      'chat-media': { 'account-1/inbound/conta.pdf': 'PDF', '../../fora.txt': 'x' },
    }
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const first = await runBackup(fakeDb(), NOW, dir)
    expect(first.media).toEqual({ copied: 1, failed: 0 })
    expect(
      await readFile(path.join(dir, 'midia/chat-media/account-1/inbound/conta.pdf'), 'utf8'),
    ).toBe('PDF')
    const second = await runBackup(fakeDb(), NOW, dir)
    expect(second.media.copied).toBe(0)
    expect(downloads).toEqual(['account-1/inbound/conta.pdf'])
  })
})

describe('BACKUP_TABLES', () => {
  it('covers every table the migrations create', () => {
    const folder = path.join(process.cwd(), 'supabase/migrations')
    const created = new Set<string>()
    for (const file of readdirSync(folder)) {
      const sql = readFileSync(path.join(folder, file), 'utf8')
      for (const m of sql.matchAll(
        /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?(?:public\.)?([a-z_]+)\s*\(/gi,
      )) {
        created.add(m[1])
      }
    }
    expect([...created].sort()).toEqual(
      [...Object.keys(BACKUP_TABLES), ...SKIPPED_TABLES].sort(),
    )
  })
})
