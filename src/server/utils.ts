import { createHash } from "node:crypto";
import { customAlphabet } from "nanoid";

export const SESSION_COOKIE_NAME = "family_session";
export const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7;
export const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;
export const MAX_MESSAGE_LENGTH = 2000;
export const MAX_ROOM_TITLE_LENGTH = 48;
export const MAX_NICKNAME_LENGTH = 24;

const createId = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", 20);
const IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif"
]);

const ATTACHMENT_MIME_TYPES = new Set([
  ...IMAGE_MIME_TYPES,
  "audio/webm",
  "audio/mp4",
  "audio/mpeg",
  "audio/aac",
  "audio/ogg",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "application/pdf",
  "text/plain"
]);

export function newId(): string {
  return createId();
}

export function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export function sanitizeText(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\0/g, "").trim().slice(0, MAX_MESSAGE_LENGTH);
}

export function sanitizeFilename(filename: string): string {
  const cleaned = filename.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
  return cleaned || "attachment";
}

export function sanitizeNickname(nickname: string): string {
  return nickname.trim().replace(/\s+/g, " ").slice(0, MAX_NICKNAME_LENGTH);
}

export function sanitizeRoomTitle(title: string): string {
  return title.trim().replace(/\s+/g, " ").slice(0, MAX_ROOM_TITLE_LENGTH);
}

export function isImageMimeType(mimeType: string): boolean {
  return IMAGE_MIME_TYPES.has(mimeType);
}

export function isAllowedAttachmentMimeType(mimeType: string): boolean {
  return ATTACHMENT_MIME_TYPES.has(mimeType);
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }

  return cookieHeader.split(";").reduce<Record<string, string>>((acc, part) => {
    const [rawKey, ...rest] = part.trim().split("=");
    if (!rawKey) {
      return acc;
    }
    acc[rawKey] = decodeURIComponent(rest.join("="));
    return acc;
  }, {});
}

export function toIso(date: Date): string {
  return date.toISOString();
}

export function addHours(date: Date, hours: number): string {
  return new Date(date.getTime() + hours * 60 * 60 * 1000).toISOString();
}
