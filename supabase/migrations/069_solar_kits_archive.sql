-- Kits solares nunca são apagados: "excluir" na tela só arquiva o kit
-- (archived_at), para que orçamentos e vendas que já usaram ele
-- continuem com o registro. A política de DELETE sai.
ALTER TABLE solar_kits
  ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ;

DROP POLICY IF EXISTS solar_kits_delete ON solar_kits;
