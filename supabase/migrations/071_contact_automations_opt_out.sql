-- ============================================================
-- 071_contact_automations_opt_out
--
-- PontuAll: botão "Não receber automações" no contato.
-- Quando ligado, nada automático é enviado para o contato:
-- resposta da IA, acompanhamentos (follow-ups), retomadas de
-- 7/30 dias, fluxos, automações e disparos em massa. A equipe
-- continua podendo responder manualmente pela conversa.
--
-- Desfazer:
--   ALTER TABLE public.contacts
--     DROP COLUMN IF EXISTS automations_opt_out,
--     DROP COLUMN IF EXISTS automations_opt_out_at;
-- ============================================================

ALTER TABLE public.contacts
  ADD COLUMN IF NOT EXISTS automations_opt_out boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS automations_opt_out_at timestamptz;

CREATE INDEX IF NOT EXISTS contacts_automations_opt_out_idx
  ON public.contacts (account_id)
  WHERE automations_opt_out;
