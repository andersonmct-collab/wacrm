-- ============================================================
-- 063_capi_dataset
--
-- PontuAll: API de Conversões da Meta para conversas do WhatsApp.
--
--   whatsapp_config.capi_dataset_id — o conjunto de dados (dataset) que
--     a Meta liga à conta do WhatsApp (POST /{waba_id}/dataset). É para
--     ele que vão os eventos (orçamento, venda) das conversas que
--     vieram de anúncio.
--   conversion_events — cada evento enviado (ou que falhou), para não
--     mandar o mesmo duas vezes e para dar para conferir depois.
--
-- Idempotente — pode rodar de novo sem problema.
-- ============================================================

ALTER TABLE whatsapp_config
  ADD COLUMN IF NOT EXISTS capi_dataset_id TEXT;

CREATE TABLE IF NOT EXISTS conversion_events (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id  UUID REFERENCES conversations(id) ON DELETE SET NULL,
  ad_referral_id   UUID REFERENCES ad_referrals(id) ON DELETE SET NULL,
  event_name       TEXT NOT NULL,            -- LeadSubmitted, QualifiedLead, Purchase
  value            NUMERIC(14,2),
  currency         TEXT,
  status           TEXT NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'sent', 'failed', 'skipped')),
  error            TEXT,
  meta_response    JSONB,
  sent_at          TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Um evento de cada tipo por conversa (venda fechada conta uma vez).
CREATE UNIQUE INDEX IF NOT EXISTS conversion_events_conv_event_uidx
  ON conversion_events (conversation_id, event_name);
CREATE INDEX IF NOT EXISTS conversion_events_account_idx
  ON conversion_events (account_id, created_at DESC);

ALTER TABLE conversion_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS conversion_events_select ON conversion_events;
CREATE POLICY conversion_events_select ON conversion_events FOR SELECT
  USING (is_account_member(account_id));
-- Escrita só pelo servidor (service role).
