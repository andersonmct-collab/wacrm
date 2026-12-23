# Cópia de segurança do CRM (PontuAll)

O plano gratuito do Supabase não guarda cópias. Por isso o próprio CRM faz
uma por dia.

## Cópia diária na Hostinger

O cron da Hostinger chama `/api/maintenance/backup` uma vez por dia. A rota:

- lê todas as tabelas e grava `dados-AAAA-MM-DD.json.gz` em
  `~/domains/crm.pontuall.com.br/crm-backups/`, fora da pasta pública do site;
- lê o arquivo de volta para conferir e guarda os últimos 30;
- copia fotos, áudios e PDFs que ainda não estavam em
  `~/domains/crm.pontuall.com.br/crm-backups/midia/`;
- se algo falhar, manda uma notificação para o celular do dono.

A senha de login não entra na cópia. As chaves da Meta e da IA entram
criptografadas: sem a variável `ENCRYPTION_KEY` elas não abrem, e num
projeto novo com a mesma `ENCRYPTION_KEY` voltam a funcionar.

Comando do cron (todo dia às 03:20 de Brasília, 06:20 UTC):

```
20 6 * * * /bin/bash -c 'set -a; . ~/domains/crm.pontuall.com.br/hbuilds/config/.env; curl -s -m 290 -H "x-cron-secret: $AUTOMATION_CRON_SECRET" https://crm.pontuall.com.br/api/maintenance/backup'
```

## Restaurar

Sempre num projeto Supabase **novo**. O arquivo gerado se recusa a rodar
num banco que já tenha mensagens.

1. Crie o projeto e aplique todas as migrations (`supabase db push`).
2. Cadastre o usuário com o mesmo e-mail e anote o ID novo
   (Authentication → Users). O ID antigo está em `users`, dentro da cópia.
3. Gere o SQL, trocando o ID do usuário e o endereço do projeto:
   ```
   node scripts/restaurar-backup.mjs dados-AAAA-MM-DD.json.gz \
     --trocar ID-ANTIGO=ID-NOVO \
     --trocar PROJETO-ANTIGO.supabase.co=PROJETO-NOVO.supabase.co \
     > restaurar.sql
   ```
4. Aplique: `psql "$NOVA_DB_URL" -v ON_ERROR_STOP=1 -f restaurar.sql`.
5. Envie `~/domains/crm.pontuall.com.br/crm-backups/midia/` para os baldes de mesmo nome no Storage.
6. Troque na Hostinger as variáveis do Supabase e publique de novo.

Os gatilhos ficam desligados durante a restauração, então nada é reenviado
à Meta nem aos clientes.

## Segunda cópia no GitHub (opcional)

O workflow `db-backup.yml` faz uma cópia criptografada fora da Hostinger.
Só funciona com os segredos `SUPABASE_DB_URL` e `BACKUP_PASSPHRASE`
cadastrados em GitHub → Settings → Secrets and variables → Actions. Sem
eles a execução falha em vermelho. Depois de cadastrar, descomente o
`schedule` no arquivo para rodar todo dia.
