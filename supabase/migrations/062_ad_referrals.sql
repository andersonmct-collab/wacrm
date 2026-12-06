-- ============================================================
-- 062_ad_referrals
--
-- PontuAll: de qual anúncio veio cada conversa (Click-to-WhatsApp).
--
-- Quando alguém toca num anúncio do Facebook/Instagram que abre o
-- WhatsApp, a Meta manda um objeto `referral` junto com a primeira
-- mensagem. Ele traz o ID do anúncio (`source_id`), o título e o texto
-- do anúncio e o `ctwa_clid` — o código daquele clique, que é o que a
-- API de Conversões da Meta exige para atribuir um evento (orçamento,
-- venda) ao anúncio certo. Anúncios no Status do WhatsApp não mandam
-- `ctwa_clid`.
--
--   ad_referrals — um registro por mensagem que chegou com `referral`
--     (o mesmo contato pode clicar em vários anúncios ao longo do tempo).
--   conversations.last_ad_* — atalho para a caixa de entrada mostrar
--     "veio do anúncio X" sem precisar de join.
--
-- Idempotente — pode rodar de novo sem problema.
-- ============================================================

CREATE TABLE IF NOT EXISTS ad_referrals (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  conversation_id  UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  contact_id       UUID REFERENCES contacts(id) ON DELETE SET NULL,
  -- ID da mensagem do WhatsApp (wamid) que trouxe o referral.
  wa_message_id    TEXT NOT NULL,
  ctwa_clid        TEXT,
  source_id        TEXT,          -- ID do anúncio na Meta
  source_type      TEXT,          -- 'ad' ou 'post'
  source_url       TEXT,
  headline         TEXT,
  body             TEXT,
  media_type       TEXT,
  raw              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS ad_referrals_message_uidx
  ON ad_referrals (account_id, wa_message_id);
CREATE INDEX IF NOT EXISTS ad_referrals_conversation_idx
  ON ad_referrals (conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ad_referrals_source_idx
  ON ad_referrals (account_id, source_id);

ALTER TABLE ad_referrals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ad_referrals_select ON ad_referrals;
CREATE POLICY ad_referrals_select ON ad_referrals FOR SELECT
  USING (is_account_member(account_id));
-- Escrita só pelo servidor (service role), que ignora RLS.

ALTER TABLE conversations
  ADD COLUMN IF NOT EXISTS last_ad_source_id TEXT,
  ADD COLUMN IF NOT EXISTS last_ad_headline  TEXT,
  ADD COLUMN IF NOT EXISTS last_ad_at        TIMESTAMPTZ;
