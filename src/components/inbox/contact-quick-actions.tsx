"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Copy, MessageCircle, Phone, UserPlus } from "lucide-react";
import type { Contact } from "@/types";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  contactPhoneDigits,
  saveContactToDevice,
  telLink,
  whatsappLink,
} from "@/lib/contacts/quick-actions";
import { contactHandle } from "@/lib/whatsapp/wa-identity";

/**
 * Tap the contact's name → save to phone contacts, open in the phone's
 * own WhatsApp, call, or copy the number. Used when the 24-hour window
 * has closed and the team follows up from their personal phone.
 */
export function ContactQuickActionsMenu({
  contact,
  children,
  className,
}: {
  contact: Contact;
  children: ReactNode;
  className?: string;
}) {
  const t = useTranslations("Inbox.contactActions");
  const hasPhone = contactPhoneDigits(contact) !== "";

  const handleSave = async () => {
    try {
      await saveContactToDevice(contact, t("vcardNote"));
    } catch (err) {
      console.error("Failed to save contact to device:", err);
      toast.error(t("saveFailed"));
    }
  };

  const handleOpenWhatsapp = () => {
    const url = whatsappLink(contact);
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleCall = () => {
    const url = telLink(contact);
    if (url) window.location.href = url;
  };

  const handleCopy = async () => {
    const handle = hasPhone ? `+${contactPhoneDigits(contact)}` : contactHandle(contact);
    if (!handle) return;
    try {
      await navigator.clipboard.writeText(handle);
      toast.success(t("copied"));
    } catch {
      toast.error(t("copyFailed"));
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn("cursor-pointer rounded-md text-left outline-none hover:bg-muted/60", className)}
        aria-label={t("open")}
        title={t("open")}
      >
        {children}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56 border-border bg-popover">
        <DropdownMenuGroup>
        <DropdownMenuLabel className="truncate text-xs text-muted-foreground">
          {contact.name || contactHandle(contact)}
        </DropdownMenuLabel>
        <DropdownMenuItem onClick={handleSave} disabled={!hasPhone} className="text-sm">
          <UserPlus className="h-4 w-4" />
          {t("save")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={handleOpenWhatsapp} disabled={!hasPhone} className="text-sm">
          <MessageCircle className="h-4 w-4" />
          {t("openWhatsapp")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={handleCall} disabled={!hasPhone} className="text-sm">
          <Phone className="h-4 w-4" />
          {t("call")}
        </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator className="bg-border" />
        <DropdownMenuItem onClick={handleCopy} className="text-sm">
          <Copy className="h-4 w-4" />
          {t("copy")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
