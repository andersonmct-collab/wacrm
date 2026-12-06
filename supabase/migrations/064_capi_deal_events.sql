-- ============================================================
-- 064_capi_deal_events
--
-- PontuAll: quando um negócio (deal) muda de etapa no pipeline, enfileira
-- o evento da API de Conversões da Meta — só se a conversa veio de um
-- anúncio Click-to-WhatsApp com ctwa_clid (migration 062).
--
--   Etapa "Qualificado"       → QualifiedLead
--   Etapa "Proposta enviada"  → LeadSubmitted
--   Etapa "Ganho"             → Purchase (com o valor do negócio)
--
-- O evento fica em conversion_events com status 'pending'; o servidor
-- (rota /api/meta/capi/cron, chamada pelo cron da Hostinger) envia.
-- Um evento de cada tipo por conversa (índice único da migration 063).
--
-- Idempotente — pode rodar de novo sem problema.
-- ============================================================

CREATE OR REPLACE FUNCTION public.capi_event_for_stage(p_stage_name TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN lower(trim(p_stage_name)) IN ('qualificado', 'qualificada', 'lead qualificado')
      THEN 'QualifiedLead'
    WHEN lower(trim(p_stage_name)) IN ('proposta enviada', 'orçamento enviado', 'orcamento enviado', 'proposta')
      THEN 'LeadSubmitted'
    WHEN lower(trim(p_stage_name)) IN ('ganho', 'venda fechada', 'fechado', 'ganha')
      THEN 'Purchase'
    ELSE NULL
  END
$$;

CREATE OR REPLACE FUNCTION public.enqueue_capi_event_on_deal()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_stage_name   TEXT;
  v_event        TEXT;
  v_conv_id      UUID;
  v_referral_id  UUID;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.stage_id IS NOT DISTINCT FROM OLD.stage_id THEN
    RETURN NEW;
  END IF;

  SELECT name INTO v_stage_name FROM pipeline_stages WHERE id = NEW.stage_id;
  v_event := capi_event_for_stage(v_stage_name);
  IF v_event IS NULL THEN
    RETURN NEW;
  END IF;

  -- Conversa do negócio; se não tiver, a conversa do contato.
  v_conv_id := NEW.conversation_id;
  IF v_conv_id IS NULL THEN
    SELECT id INTO v_conv_id FROM conversations
     WHERE contact_id = NEW.contact_id AND account_id = NEW.account_id
     ORDER BY created_at ASC LIMIT 1;
  END IF;
  IF v_conv_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Último clique em anúncio com ctwa_clid nessa conversa.
  SELECT id INTO v_referral_id FROM ad_referrals
   WHERE conversation_id = v_conv_id AND ctwa_clid IS NOT NULL
   ORDER BY created_at DESC LIMIT 1;
  IF v_referral_id IS NULL THEN
    RETURN NEW;  -- não veio de anúncio: nada a avisar
  END IF;

  INSERT INTO conversion_events
    (account_id, conversation_id, ad_referral_id, event_name, value, currency)
  VALUES
    (NEW.account_id, v_conv_id, v_referral_id, v_event,
     CASE WHEN v_event = 'Purchase' AND NEW.value > 0 THEN NEW.value END,
     'BRL')
  ON CONFLICT (conversation_id, event_name) DO NOTHING;

  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  -- Nunca impedir a mudança de etapa por causa disso.
  RAISE WARNING 'enqueue_capi_event_on_deal: %', SQLERRM;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS deals_enqueue_capi_event ON deals;
CREATE TRIGGER deals_enqueue_capi_event
  AFTER INSERT OR UPDATE OF stage_id ON deals
  FOR EACH ROW EXECUTE FUNCTION public.enqueue_capi_event_on_deal();
