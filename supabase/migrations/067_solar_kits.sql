-- ============================================================
-- 067_solar_kits
--
-- PontuAll: cadastro único dos kits de energia solar, com o custo
-- de cada item (kit do fornecedor, frete e seguro, materiais da
-- instalação) e o preço de venda. Serve de fonte para orçamento,
-- anúncios e, se o dono quiser, para a IA de atendimento.
--
-- Custos e margem são informação interna: só owner/admin leem e
-- escrevem (RLS). A IA de atendimento NÃO lê esta tabela.
--
--   items: lista JSON de { label, amount, kind }, onde kind é
--     'kit'      — faturado direto pelo fornecedor ao cliente
--                  (fica fora da NF da empresa, portanto fora do imposto)
--     'material' — material comprado pela empresa
--     'outro'    — qualquer outro custo direto
--
-- O custo total e a margem são calculados na tela (src/lib/kits/calc.ts):
--   imposto = tax_rate × (preço de venda − itens 'kit')
--   total   = itens + projeto + dias de obra × custo do dia + imposto
--
-- Idempotente — pode rodar de novo sem problema.
-- ============================================================

CREATE TABLE IF NOT EXISTS solar_kits (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id       UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  generation_kwh   INTEGER,                 -- geração média por mês
  power_kwp        NUMERIC(8,2),
  inverter         TEXT,
  modules          TEXT,
  structure        TEXT,
  supplier         TEXT,
  quoted_at        DATE,                    -- data da cotação dos custos
  items            JSONB NOT NULL DEFAULT '[]'::jsonb,
  project_cost     NUMERIC(12,2) NOT NULL DEFAULT 0,
  labor_days       NUMERIC(5,1)  NOT NULL DEFAULT 0,
  labor_day_cost   NUMERIC(12,2) NOT NULL DEFAULT 0,
  tax_rate         NUMERIC(6,4)  NOT NULL DEFAULT 0,   -- 0.06 = 6%
  sale_price       NUMERIC(12,2),           -- preço à vista
  installment_60x  NUMERIC(12,2),           -- parcela "a partir de" em 60x
  active           BOOLEAN NOT NULL DEFAULT true,
  position         INTEGER NOT NULL DEFAULT 0,
  notes            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT solar_kits_items_is_array CHECK (jsonb_typeof(items) = 'array')
);

CREATE INDEX IF NOT EXISTS solar_kits_account_idx
  ON solar_kits (account_id, position, generation_kwh);

ALTER TABLE solar_kits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS solar_kits_select ON solar_kits;
CREATE POLICY solar_kits_select ON solar_kits FOR SELECT
  USING (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS solar_kits_insert ON solar_kits;
CREATE POLICY solar_kits_insert ON solar_kits FOR INSERT
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS solar_kits_update ON solar_kits;
CREATE POLICY solar_kits_update ON solar_kits FOR UPDATE
  USING (is_account_member(account_id, 'admin'))
  WITH CHECK (is_account_member(account_id, 'admin'));
DROP POLICY IF EXISTS solar_kits_delete ON solar_kits;
CREATE POLICY solar_kits_delete ON solar_kits FOR DELETE
  USING (is_account_member(account_id, 'admin'));

CREATE OR REPLACE FUNCTION solar_kits_touch_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS solar_kits_touch ON solar_kits;
CREATE TRIGGER solar_kits_touch BEFORE UPDATE ON solar_kits
  FOR EACH ROW EXECUTE FUNCTION solar_kits_touch_updated_at();

-- ------------------------------------------------------------
-- redeem_invitation passa a checar solar_kits também, para nunca
-- apagar o cadastro de kits junto com uma conta antiga. Mesma função
-- da 065, só com a linha de solar_kits a mais.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_config WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ad_referrals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversion_events WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM solar_kits WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;
