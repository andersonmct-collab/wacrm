-- ============================================================
-- 074_tighten_grants
--
-- PontuAll: deixa cada função do banco acessível só para quem a usa.
-- As migrations antigas já faziam isso, mas o projeto tinha uma
-- permissão padrão que devolvia o acesso.
--
--   1. Funções de gatilho e de uso interno: só o service role executa.
--      Gatilho não depende de EXECUTE para disparar.
--   2. Funções que a tela chama com login: tira de quem não tem login.
--   3. search_path fixo nas que faltavam.
--   4. Cópias antigas da configuração da IA saem do schema público e vão
--      para o schema `backup`. Nada é apagado.
--
-- Continuam abertas sem login, de propósito: is_account_member (usada
-- pelas regras de acesso) e peek_invitation (tela de convite).
--
-- Voltar atrás: o bloco comentado no fim do arquivo.
-- Idempotente.
-- ============================================================

DO $$
DECLARE
  fn regprocedure;
BEGIN
  FOR fn IN
    SELECT p.oid::regprocedure
    FROM pg_proc p
    WHERE p.pronamespace = 'public'::regnamespace
      AND p.proname = ANY (ARRAY[
        -- gatilhos
        'broadcast_recipient_aggregate_trigger',
        'enforce_account_identity_columns',
        'enforce_conversation_assignee_membership',
        'enforce_profile_privilege_columns',
        'enqueue_capi_event_on_deal',
        'handle_new_user',
        'notify_conversation_assigned',
        'solar_kits_touch_updated_at',
        'stamp_conversation_closed_at',
        'stamp_deal_closed_at',
        'track_conversation_message_times',
        'update_ai_configs_updated_at',
        'update_ai_knowledge_documents_updated_at',
        'update_updated_at_column',
        -- uso interno do servidor
        '_bcast_bump',
        '_bcast_cols_for_status',
        'bump_conversation_on_inbound',
        'capi_event_for_stage',
        'claim_ai_reply_slot',
        'create_broadcast_with_recipients',
        'increment_automation_execution_count',
        'increment_flow_execution_count',
        'list_timed_out_flow_runs',
        'merge_duplicate_contacts',
        'merge_duplicate_conversations',
        'recompute_broadcast_counts',
        'record_webhook_failure'
      ])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn);
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.touch_presence(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.touch_presence(text) TO authenticated;

ALTER FUNCTION public._bcast_cols_for_status(text) SET search_path = public;
ALTER FUNCTION public.capi_event_for_stage(text) SET search_path = public;
ALTER FUNCTION public.update_ai_configs_updated_at() SET search_path = public;
ALTER FUNCTION public.update_ai_knowledge_documents_updated_at() SET search_path = public;
ALTER FUNCTION public.update_updated_at_column() SET search_path = public;

CREATE SCHEMA IF NOT EXISTS backup;
REVOKE ALL ON SCHEMA backup FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  t text;
BEGIN
  FOR t IN
    SELECT tablename FROM pg_tables
    WHERE schemaname = 'public' AND tablename LIKE '\_bkp\_%'
  LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('ALTER TABLE public.%I SET SCHEMA backup', t);
  END LOOP;
END $$;

-- ------------------------------------------------------------
-- Voltar atrás:
--
--   GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated;
--   REVOKE EXECUTE ON FUNCTION public.claim_ai_reply_slot(uuid, integer) FROM authenticated;
--   GRANT EXECUTE ON FUNCTION public.touch_presence(text) TO anon;
--   DO $$ DECLARE t text; BEGIN
--     FOR t IN SELECT tablename FROM pg_tables
--       WHERE schemaname = 'backup' AND tablename LIKE '\_bkp\_%'
--     LOOP EXECUTE format('ALTER TABLE backup.%I SET SCHEMA public', t); END LOOP;
--   END $$;
-- ------------------------------------------------------------
