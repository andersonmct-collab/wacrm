-- ============================================================
-- 066_ai_ignores_assignee
--
-- PontuAll: o responsável atribuído (assigned_agent_id) é só quem
-- acompanha a conversa — a IA continua atendendo. Só a pausa
-- (ai_autoreply_disabled, botão "Pausar IA") faz a IA parar.
-- Mesma função da 053, sem a condição "assigned_agent_id IS NULL".
-- ============================================================

CREATE OR REPLACE FUNCTION public.claim_ai_reply_slot(
  conversation_id uuid,
  max_replies integer
)
RETURNS boolean AS $$
  WITH claimed AS (
    UPDATE conversations
    SET ai_reply_count = ai_reply_count + 1
    WHERE id = conversation_id
      AND ai_reply_count < max_replies
      AND NOT ai_autoreply_disabled
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM claimed);
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.claim_ai_reply_slot(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_ai_reply_slot(UUID, INTEGER) TO service_role;
