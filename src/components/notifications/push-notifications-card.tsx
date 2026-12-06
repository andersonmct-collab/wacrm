"use client";

import { BellRing, CircleAlert, Download, Loader2, Smartphone } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { usePushSetup } from "@/hooks/use-push-setup";

/**
 * PontuAll: cartão "App e notificações no celular" (Configurações →
 * Perfil). Instala o app e liga o push neste aparelho.
 */
export function PushNotificationsCard({ className }: { className?: string }) {
  const p = usePushSetup();

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Smartphone className="size-4 text-muted-foreground" />
          App e notificações no celular
        </CardTitle>
        <CardDescription>
          Instale o CRM como app e receba avisos mesmo com ele fechado: mensagens novas
          de clientes e, com destaque, quando a IA passar uma conversa para você.
          Vale para este aparelho.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!p.standalone && (
          <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-foreground">Instalar o app</p>
              <p className="text-xs text-muted-foreground">
                {p.installable
                  ? "Coloca o ícone PontuAll na tela inicial e abre em tela cheia."
                  : "No Chrome do Android: menu ⋮ → “Instalar app” (ou “Adicionar à tela inicial”)."}
              </p>
            </div>
            {p.installable && (
              <Button size="sm" onClick={() => void p.install()}>
                <Download className="size-4" />
                Instalar
              </Button>
            )}
          </div>
        )}

        {p.loading ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        ) : p.support === "needs-install" ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CircleAlert className="size-4 shrink-0" />
            No iPhone, instale primeiro (Compartilhar → “Adicionar à Tela de Início”) e
            abra pelo ícone para ativar as notificações.
          </p>
        ) : p.support === "unsupported" ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CircleAlert className="size-4 shrink-0" />
            Este navegador não aceita notificações push. Use o Chrome.
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  Notificações neste aparelho
                </p>
                <p className="text-xs text-muted-foreground">
                  {p.subscribed
                    ? "Ativadas. Chegam mesmo com o app fechado."
                    : p.permission === "denied"
                      ? "Bloqueadas nas configurações do aparelho."
                      : "Ao ativar, o aparelho pede permissão."}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {p.busy && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
                <Switch
                  checked={p.subscribed}
                  disabled={p.busy}
                  onCheckedChange={(next) => void (next ? p.enable() : p.disable())}
                  aria-label="Notificações neste aparelho"
                />
              </div>
            </div>

            {p.subscribed && (
              <>
                <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">
                      Avisar toda mensagem nova
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Desligado: só avisa quando a IA precisar de você.
                    </p>
                  </div>
                  <Switch
                    checked={p.notifyAll}
                    onCheckedChange={(next) => void p.changeNotifyAll(next)}
                    aria-label="Avisar toda mensagem nova"
                  />
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={p.busy}
                  onClick={() => void p.test()}
                >
                  <BellRing className="size-4" />
                  Enviar notificação de teste
                </Button>
              </>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
