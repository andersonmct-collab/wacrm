#!/usr/bin/env node
/**
 * Transforma uma cópia do CRM (dados-AAAA-MM-DD.json.gz) num arquivo SQL
 * para restaurar num projeto Supabase NOVO, já com as migrations.
 *
 *   node scripts/restaurar-backup.mjs dados-2026-12-23.json.gz \
 *     --trocar ID-ANTIGO=ID-NOVO > restaurar.sql
 *
 * --trocar substitui um texto por outro em toda a cópia; pode repetir. Use
 * para o ID do usuário e para o endereço do projeto. Passo a passo em
 * docs/backup-banco.md.
 */
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'

const args = process.argv.slice(2)
const file = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--trocar')
if (!file) {
  console.error('uso: restaurar-backup.mjs <arquivo.json.gz> [--trocar antigo=novo]...')
  process.exit(1)
}

let text = gunzipSync(readFileSync(file)).toString()
args.forEach((arg, i) => {
  if (args[i - 1] !== '--trocar') return
  const cut = arg.indexOf('=')
  if (cut < 1) throw new Error(`--trocar inválido: ${arg}`)
  text = text.replaceAll(arg.slice(0, cut), arg.slice(cut + 1))
})
const backup = JSON.parse(text)
if (backup.version !== 1) throw new Error(`versão desconhecida: ${backup.version}`)

/** Delimitador que não aparece no conteúdo, então nada precisa de escape. */
let tag = 'copia'
while (text.includes(`$${tag}$`)) tag += 'x'

const names = Object.keys(backup.tables)
for (const name of names) {
  if (!/^[a-z_]+$/.test(name)) throw new Error(`nome de tabela inesperado: ${name}`)
}

const out = [
  'BEGIN;',
  // Trava: nunca apagar um CRM que já tem conversas.
  `DO $guard$ BEGIN
  IF EXISTS (SELECT 1 FROM public.messages) THEN
    RAISE EXCEPTION 'este banco já tem mensagens; restaure num projeto novo';
  END IF;
END $guard$;`,
  // Desliga gatilhos: restaurar não pode reenviar eventos à Meta.
  'SET LOCAL session_replication_role = replica;',
  `TRUNCATE ${names.map((n) => `public.${n}`).join(', ')} CASCADE;`,
  // Colunas calculadas pelo banco não aceitam valor.
  `CREATE FUNCTION pg_temp.restaurar(tabela text, linhas json) RETURNS void
LANGUAGE plpgsql AS $fn$
DECLARE cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO cols
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = tabela AND is_generated = 'NEVER';
  EXECUTE format(
    'INSERT INTO public.%I (%s) SELECT %s FROM json_populate_recordset(NULL::public.%I, $1)',
    tabela, cols, cols, tabela
  ) USING linhas;
END $fn$;`,
]
for (const name of names) {
  const rows = backup.tables[name]
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = JSON.stringify(rows.slice(i, i + 500))
    out.push(`SELECT pg_temp.restaurar('${name}', $${tag}$${chunk}$${tag}$::json);`)
  }
}
out.push('COMMIT;', '')
process.stdout.write(out.join('\n'))
