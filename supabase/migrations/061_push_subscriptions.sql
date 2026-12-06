-- ============================================================
-- 061_push_subscriptions
--
-- PontuAll: notificações push do app instalável (PWA).
--
--   push_subscriptions — um registro por aparelho/navegador que ativou
--     as notificações. `notify_all` = avisar toda mensagem nova de
--     cliente; quando falso, só avisa quando a IA chama o dono.
--   push_vapid_keys — o par de chaves VAPID que assina os pushes. Gerado
--     pelo servidor no primeiro uso; só o service role lê (RLS ligado e
--     sem nenhuma policy), para a chave privada nunca chegar ao navegador.
--
-- Idempotente — pode rodar de novo sem problema.
-- ============================================================

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id    UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  user_id       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint      TEXT NOT NULL UNIQUE,
  p256dh        TEXT NOT NULL,
  auth          TEXT NOT NULL,
  notify_all    BOOLEAN NOT NULL DEFAULT TRUE,
  user_agent    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at  TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS push_subscriptions_account_idx
  ON push_subscriptions (account_id);

ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_subscriptions_select_own ON push_subscriptions;
CREATE POLICY push_subscriptions_select_own ON push_subscriptions FOR SELECT
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS push_subscriptions_delete_own ON push_subscriptions;
CREATE POLICY push_subscriptions_delete_own ON push_subscriptions FOR DELETE
  USING (user_id = auth.uid());

CREATE TABLE IF NOT EXISTS push_vapid_keys (
  id           SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  public_key   TEXT NOT NULL,
  private_key  TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE push_vapid_keys ENABLE ROW LEVEL SECURITY;
