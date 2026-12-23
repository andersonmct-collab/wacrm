-- ============================================================
-- 073_webhook_events
--
-- PontuAll: fila durável das mensagens recebidas do WhatsApp. O evento
-- é gravado antes de responder 200 à Meta e apagado quando termina de
-- ser processado; o que sobrar é reprocessado pelo cron. Ver
-- src/lib/whatsapp/webhook-queue.ts.
--
-- Só o service role acessa: RLS ligada, sem política e sem grant.
--
-- Voltar atrás: DROP TABLE public.webhook_events;
-- (o código funciona sem a tabela, só perde o reprocessamento)
--
-- Idempotente.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.webhook_events (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payload     JSONB NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0,
  last_error  TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  claimed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS webhook_events_claimed_idx
  ON public.webhook_events (claimed_at);

ALTER TABLE public.webhook_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.webhook_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.webhook_events TO service_role;
