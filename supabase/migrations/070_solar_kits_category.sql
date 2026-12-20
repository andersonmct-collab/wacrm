-- Kits solares: categoria do kit, para a tela separar os kits on-grid
-- dos kits híbridos (com bateria) em linhas próprias.
--   'on_grid' — padrão, todos os kits que já existiam
--   'hybrid'  — kit solar híbrido (inversor híbrido + bateria)
-- Aditiva e reversível: ALTER TABLE solar_kits DROP COLUMN category;
ALTER TABLE solar_kits
  ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'on_grid';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'solar_kits_category_check'
  ) THEN
    ALTER TABLE solar_kits
      ADD CONSTRAINT solar_kits_category_check
      CHECK (category IN ('on_grid', 'hybrid'));
  END IF;
END $$;
