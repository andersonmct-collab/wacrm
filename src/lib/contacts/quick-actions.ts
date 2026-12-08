import type { Contact } from "@/types";

/**
 * Helpers for reaching a contact outside the CRM (PontuAll).
 *
 * After the 24-hour customer-service window closes the Cloud API only
 * accepts approved templates, so the team falls back to their own phone:
 * save the lead to the phone's contacts (vCard), open the chat in the
 * phone's own WhatsApp (wa.me) or call.
 */

/** Digits-only phone with country code, or "" for a username-only contact. */
export function contactPhoneDigits(contact: Pick<Contact, "phone" | "phone_normalized">): string {
  const raw = contact.phone_normalized || contact.phone || "";
  return raw.replace(/\D/g, "");
}

function escapeVCard(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

/** vCard 3.0 text for the contact (understood by iOS and Android). */
export function buildContactVCard(contact: Contact, note?: string): string {
  const digits = contactPhoneDigits(contact);
  const name = (contact.name || "").trim() || (digits ? `+${digits}` : "Contato");
  const lines = [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `N:${escapeVCard(name)};;;;`,
    `FN:${escapeVCard(name)}`,
  ];
  if (digits) lines.push(`TEL;TYPE=CELL:+${digits}`);
  if (contact.email) lines.push(`EMAIL:${escapeVCard(contact.email)}`);
  if (contact.company) lines.push(`ORG:${escapeVCard(contact.company)}`);
  if (note) lines.push(`NOTE:${escapeVCard(note)}`);
  lines.push("END:VCARD");
  return lines.join("\r\n") + "\r\n";
}

function safeFileName(name: string): string {
  const cleaned = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-zA-Z0-9 _-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
  return cleaned || "contato";
}

/**
 * Hands the vCard to the phone: the share sheet where file sharing is
 * supported (lets the user pick "Contatos"), otherwise a .vcf download,
 * which iOS and Android open with "Adicionar contato".
 */
export async function saveContactToDevice(contact: Contact, note?: string): Promise<void> {
  const vcard = buildContactVCard(contact, note);
  const fileName = `${safeFileName(contact.name || contactPhoneDigits(contact))}.vcf`;
  const blob = new Blob([vcard], { type: "text/vcard;charset=utf-8" });

  const isTouch =
    typeof navigator !== "undefined" &&
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

  if (isTouch && typeof File !== "undefined" && navigator.canShare) {
    const file = new File([blob], fileName, { type: "text/vcard" });
    if (navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: contact.name || fileName });
        return;
      } catch (err) {
        // User closed the share sheet: nothing else to do.
        if (err instanceof DOMException && err.name === "AbortError") return;
        // Any other failure falls through to the plain download.
      }
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Opens the chat in the phone's own WhatsApp app (not the CRM number). */
export function whatsappLink(contact: Contact): string | null {
  const digits = contactPhoneDigits(contact);
  return digits ? `https://wa.me/${digits}` : null;
}

export function telLink(contact: Contact): string | null {
  const digits = contactPhoneDigits(contact);
  return digits ? `tel:+${digits}` : null;
}
