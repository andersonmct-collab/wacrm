-- Kits solares: texto próprio do orçamento para o WhatsApp.
-- Usado pelo botão "Orçamento de kit" da conversa, que coloca o texto
-- na caixa de mensagem para revisar antes de enviar.
--   NULL — usa o texto padrão, montado na tela com os dados do kit
--          (src/lib/kits/quote-message.ts), então acompanha o preço.
-- A tabela já tem RLS (067): só owner/admin leem e escrevem.
-- Aditiva e reversível: ALTER TABLE solar_kits DROP COLUMN quote_message;
ALTER TABLE solar_kits
  ADD COLUMN IF NOT EXISTS quote_message TEXT;
