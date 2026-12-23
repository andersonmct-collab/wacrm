import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { gunzip, gzip } from 'node:zlib'
import type { SupabaseClient } from '@supabase/supabase-js'
import { BACKUP_BUCKETS, BACKUP_TABLES } from './tables'

/**
 * PontuAll: cópia de segurança diária do CRM no servidor da Hostinger.
 *
 * O plano gratuito do Supabase não guarda cópias. Aqui o CRM lê todas as
 * tabelas, grava um arquivo por dia fora da pasta pública do site e
 * mantém os últimos 30. Fotos, áudios e PDFs são copiados uma vez só.
 * Como restaurar: docs/backup-banco.md.
 */

const PAGE = 1000
const KEEP_DAYS = 30
const FILE_RE = /^dados-\d{4}-\d{2}-\d{2}\.json\.gz$/

const zip = promisify(gzip)
const unzip = promisify(gunzip)

export interface BackupFile {
  version: 1
  created_at: string
  /** Para religar os registros ao login num projeto novo. Sem senha. */
  users: { id: string; email: string | null }[]
  tables: Record<string, Record<string, unknown>[]>
}

export interface BackupResult {
  file: string
  bytes: number
  rows: number
  media: { copied: number; failed: number }
}

export function backupDir(): string {
  return process.env.BACKUP_DIR || path.join(homedir(), 'crm-backups')
}

async function readTable(
  db: SupabaseClient,
  table: string,
  key: string,
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = []
  for (;;) {
    // Avança pela chave, não por posição: linhas criadas no meio da cópia
    // não fazem outras serem puladas.
    let query = db.from(table).select('*').order(key, { ascending: true }).limit(PAGE)
    const last = rows.at(-1)?.[key]
    if (last !== undefined) query = query.gt(key, last)
    const { data, error } = await query
    if (error) throw new Error(`${table}: ${error.message}`)
    if (!data?.length) return rows
    rows.push(...data)
  }
}

async function readUsers(db: SupabaseClient): Promise<BackupFile['users']> {
  const users: BackupFile['users'] = []
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: PAGE })
    if (error) throw new Error(`usuários: ${error.message}`)
    users.push(...data.users.map((u) => ({ id: u.id, email: u.email ?? null })))
    if (data.users.length < PAGE) return users
  }
}

async function exists(file: string): Promise<boolean> {
  return stat(file).then(
    () => true,
    () => false,
  )
}

/** Todos os arquivos de um balde, entrando nas subpastas. */
async function listObjects(db: SupabaseClient, bucket: string, prefix = ''): Promise<string[]> {
  const found: string[] = []
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await db.storage
      .from(bucket)
      .list(prefix, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } })
    if (error) throw new Error(`${bucket}/${prefix}: ${error.message}`)
    for (const item of data) {
      const full = prefix ? `${prefix}/${item.name}` : item.name
      if (item.id === null) found.push(...(await listObjects(db, bucket, full)))
      else found.push(full)
    }
    if (data.length < PAGE) return found
  }
}

async function copyMedia(
  db: SupabaseClient,
  dir: string,
): Promise<{ copied: number; failed: number }> {
  const result = { copied: 0, failed: 0 }
  for (const bucket of BACKUP_BUCKETS) {
    const root = path.resolve(dir, 'midia', bucket)
    for (const object of await listObjects(db, bucket)) {
      const target = path.resolve(root, object)
      if (!target.startsWith(root + path.sep) || (await exists(target))) continue
      const { data, error } = await db.storage.from(bucket).download(object)
      if (error || !data) {
        console.warn(`[backup] mídia não copiada ${bucket}/${object}:`, error?.message)
        result.failed++
        continue
      }
      await mkdir(path.dirname(target), { recursive: true, mode: 0o700 })
      await writeAtomically(target, Buffer.from(await data.arrayBuffer()))
      result.copied++
    }
  }
  return result
}

/** Um arquivo pela metade nunca fica com o nome definitivo. */
async function writeAtomically(target: string, content: Buffer): Promise<void> {
  const partial = `${target}.parcial`
  await writeFile(partial, content, { mode: 0o600 })
  await rename(partial, target)
}

export async function runBackup(
  db: SupabaseClient,
  now: Date = new Date(),
  dir: string = backupDir(),
): Promise<BackupResult> {
  await mkdir(dir, { recursive: true, mode: 0o700 })

  const content: BackupFile = {
    version: 1,
    created_at: now.toISOString(),
    users: await readUsers(db),
    tables: {},
  }
  let rows = 0
  for (const [table, key] of Object.entries(BACKUP_TABLES)) {
    content.tables[table] = await readTable(db, table, key)
    rows += content.tables[table].length
  }
  // Conta existe desde o primeiro login: vazio é leitura errada, e gravar
  // isso empurraria para fora uma cópia boa.
  if (content.tables.accounts.length === 0) {
    throw new Error('a leitura voltou vazia; cópia não gravada')
  }

  const name = `dados-${now.toISOString().slice(0, 10)}.json.gz`
  const target = path.join(dir, name)
  await writeAtomically(target, await zip(Buffer.from(JSON.stringify(content))))

  // Só vale como cópia o que dá para ler de volta.
  const bytes = await readFile(target)
  const check = JSON.parse((await unzip(bytes)).toString()) as BackupFile
  const readBack = Object.values(check.tables).reduce((sum, t) => sum + t.length, 0)
  if (readBack !== rows) throw new Error(`conferência: ${readBack} de ${rows} linhas`)

  const old = (await readdir(/* turbopackIgnore: true */ dir))
    .filter((f) => FILE_RE.test(f))
    .sort()
    .slice(0, -KEEP_DAYS)
  for (const file of old) await rm(path.join(dir, file))

  return { file: name, bytes: bytes.length, rows, media: await copyMedia(db, dir) }
}
