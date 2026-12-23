/**
 * Tabelas que entram na cópia de segurança e a chave usada para paginar.
 * O teste compara esta lista com as migrations: tabela nova que não estiver
 * aqui (nem em SKIPPED_TABLES) quebra o teste.
 */
export const BACKUP_TABLES: Record<string, string> = {
  account_invitations: 'id',
  accounts: 'id',
  ad_referrals: 'id',
  ai_configs: 'id',
  ai_knowledge_chunks: 'id',
  ai_knowledge_documents: 'id',
  ai_usage_log: 'id',
  api_keys: 'id',
  automation_logs: 'id',
  automation_pending_executions: 'id',
  automation_steps: 'id',
  automations: 'id',
  broadcast_recipients: 'id',
  broadcasts: 'id',
  contact_custom_values: 'id',
  contact_notes: 'id',
  contact_tags: 'id',
  contacts: 'id',
  conversations: 'id',
  conversion_events: 'id',
  custom_fields: 'id',
  deals: 'id',
  flow_nodes: 'id',
  flow_run_events: 'id',
  flow_runs: 'id',
  flows: 'id',
  message_reactions: 'id',
  message_templates: 'id',
  messages: 'id',
  notifications: 'id',
  pending_message_statuses: 'id',
  pipeline_stages: 'id',
  pipelines: 'id',
  profiles: 'id',
  push_subscriptions: 'id',
  push_vapid_keys: 'id',
  quick_replies: 'id',
  solar_kits: 'id',
  tags: 'id',
  webhook_endpoints: 'id',
  whatsapp_config: 'id',
}

/** Passageiras: quem está online agora e a fila de mensagens a processar. */
export const SKIPPED_TABLES = ['member_presence', 'webhook_events']

export const BACKUP_BUCKETS = ['chat-media', 'flow-media', 'avatars']
