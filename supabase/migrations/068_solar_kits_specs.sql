-- Kits solares: dados técnicos em campos próprios para os cards
-- (potência do inversor, quantidade e potência dos painéis).
ALTER TABLE solar_kits
  ADD COLUMN IF NOT EXISTS inverter_kw  NUMERIC(6,2),
  ADD COLUMN IF NOT EXISTS module_count INTEGER,
  ADD COLUMN IF NOT EXISTS module_watts INTEGER;
