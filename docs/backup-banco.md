# Backup do banco do CRM (PontuAll)

O plano gratuito do Supabase não guarda backups. Por isso o GitHub faz
uma cópia todo dia às 03:17 (horário de Brasília) — workflow
`.github/workflows/db-backup.yml`.

- A cópia tem: `roles.sql` (papéis), `schema.sql` (estrutura) e
  `data.sql` (dados).
- Ela é compactada e **criptografada** com a senha `BACKUP_PASSPHRASE`
  antes de sair do servidor do GitHub. Sem essa senha o arquivo não abre.
- Fica guardada 30 dias em **GitHub → Actions → "Backup diário do banco"
  → (uma execução) → Artifacts**.

## Fazer um backup agora

GitHub → Actions → "Backup diário do banco (PontuAll)" → **Run workflow**.

## Restaurar

1. Baixe o artifact do dia desejado e descompacte o `.zip` do GitHub.
2. Abra a criptografia:
   ```
   gpg -d pontuall-db-AAAA-MM-DD.tar.gz.gpg | tar xz
   ```
3. Restaure num projeto Supabase (de preferência um projeto novo, para
   não sobrescrever o atual sem querer), com a string de conexão dele:
   ```
   psql "$NOVA_DB_URL" -f roles.sql
   psql "$NOVA_DB_URL" -f schema.sql
   psql "$NOVA_DB_URL" -c "SET session_replication_role = replica" -f data.sql
   ```
4. Troque as variáveis do CRM na Hostinger para o projeto restaurado.

Arquivos do Storage (fotos e mídias espelhadas) não entram no backup do
banco.
