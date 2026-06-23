import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";

import argon2 from "argon2";
import cookie from "@fastify/cookie";
import multipart, { type MultipartFile } from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { nanoid } from "nanoid";
import { Server as SocketIOServer, type Socket as SocketIOSocket } from "socket.io";
import { z } from "zod";

import type {
  AuthResponse,
  CallAnswerPayload,
  CallBusyPayload,
  CallConfigResponse,
  CallEndedPayload,
  CallIceCandidatePayload,
  CallOfferPayload,
  BootstrapStatusResponse,
  ContactCreateRequest,
  DirectRoomCreateRequest,
  FriendLookupResponse,
  FriendRequestCreateRequest,
  IncomingCallPayload,
  MessageView,
  PushRegistrationRequest,
  PushStatusResponse,
  ProfileUpdateRequest,
  RtcIceServerConfig,
  RoomMemberRoleUpdateRequest,
  RoomCreateRequest,
  RoomJoinRequest,
  RoomsResponse,
  SocketMessageExpiredPayload,
  SocketMessageReceivedPayload,
  SocketPresencePayload
} from "../shared.js";
import { MessengerDatabase, type CleanupResult, type SessionContext } from "./db.js";
import {
  MAX_MESSAGE_LENGTH,
  MAX_NICKNAME_LENGTH,
  MAX_ROOM_TITLE_LENGTH,
  MAX_UPLOAD_BYTES,
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  addHours,
  hashToken,
  isAllowedAttachmentMimeType,
  newId,
  parseCookieHeader,
  sanitizeFilename,
  sanitizeNickname,
  sanitizeRoomTitle,
  sanitizeText,
  toIso
} from "./utils.js";

const bootstrapSchema = z.object({
  name: z.string().trim().min(3).max(48),
  messageTtlHours: z.number().int().min(1).max(168)
});

const registerSchema = z.object({
  nickname: z.string().trim().min(2).max(MAX_NICKNAME_LENGTH),
  password: z.string().min(6).max(128)
});

const loginSchema = z.object({
  nickname: z.string().trim().min(2).max(MAX_NICKNAME_LENGTH),
  password: z.string().min(6).max(128)
});

const profileUpdateSchema = z.object({
  nickname: z.string().trim().min(2).max(MAX_NICKNAME_LENGTH),
  about: z.string().trim().max(160)
});

const roomCreateSchema = z.object({
  title: z.string().trim().min(2).max(MAX_ROOM_TITLE_LENGTH)
});

const roomJoinSchema = z.object({
  joinKey: z.string().trim().min(6).max(32)
});

const directRoomCreateSchema = z.object({
  userId: z.string().min(1)
});

const contactCreateSchema = z.object({
  userId: z.string().min(1)
});

const friendRequestCreateSchema = z.object({
  publicId: z.string().trim().min(4).max(32)
});

const pushRegistrationSchema = z.object({
  token: z.string().trim().min(16).max(4096),
  platform: z.enum(["ios", "android", "web"]),
  appVersion: z.string().trim().max(64).optional(),
  deviceName: z.string().trim().max(120).optional()
});

const pushUnregisterSchema = z.object({
  token: z.string().trim().min(16).max(4096)
});

const roomMemberRoleUpdateSchema = z.object({
  role: z.enum(["admin", "basic", "reader"])
});

const messageBodySchema = z.object({
  text: z.string().max(MAX_MESSAGE_LENGTH).optional().default("")
});

interface PendingUpload {
  attachmentId: string;
  storagePath: string;
  mimeType: string;
  originalName: string;
  sizeBytes: number;
}

function statusError(statusCode: number, message: string): Error & { statusCode: number } {
  return Object.assign(new Error(message), { statusCode });
}

interface SocketAckResponse {
  ok: boolean;
  error?: string;
  code?: "busy" | "forbidden" | "invalid" | "timeout" | "not-found" | "unavailable";
}

interface ActiveCallState {
  id: string;
  roomId: string;
  callerUserId: string;
  calleeUserId: string;
  status: "ringing" | "active";
  timeoutHandle: ReturnType<typeof setTimeout> | null;
}

interface ResolvedRtcConfig {
  iceServers: RtcIceServerConfig[];
  requireTls: boolean;
  technicalLogsEnabled: boolean;
  error: string | null;
}

const DEV_RTC_FALLBACK: RtcIceServerConfig[] = [{ urls: "stun:stun.l.google.com:19302" }];
const CALL_RINGING_TTL_MS = 30_000;

function isEnabledEnv(value: string | undefined): boolean {
  return value?.trim().toLowerCase() === "true";
}

function parseRtcUrls(value: string | undefined): string[] {
  if (!value) {
    return [];
  }

  return value
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function resolveRtcConfig(): ResolvedRtcConfig {
  const requireTls = isEnabledEnv(process.env.RTC_REQUIRE_TLS);
  const technicalLogsEnabled = isEnabledEnv(process.env.CALL_TECHNICAL_LOGS);
  const stunUrls = parseRtcUrls(process.env.RTC_STUN_URLS);
  const turnUrls = parseRtcUrls(process.env.RTC_TURN_URLS);
  const turnUsername = process.env.RTC_TURN_USERNAME?.trim();
  const turnCredential = process.env.RTC_TURN_CREDENTIAL?.trim();
  const iceServers: RtcIceServerConfig[] = [];

  if (stunUrls.length > 0) {
    iceServers.push({
      urls: stunUrls.length === 1 ? stunUrls[0] : stunUrls
    });
  }

  if (turnUrls.length > 0) {
    if (!turnUsername || !turnCredential) {
      return {
        iceServers: [],
        requireTls,
        technicalLogsEnabled,
        error: "TURN настроен не полностью. Укажите RTC_TURN_USERNAME и RTC_TURN_CREDENTIAL."
      };
    }

    iceServers.push({
      urls: turnUrls.length === 1 ? turnUrls[0] : turnUrls,
      username: turnUsername,
      credential: turnCredential
    });
  }

  if (iceServers.length > 0) {
    return {
      iceServers,
      requireTls,
      technicalLogsEnabled,
      error: null
    };
  }

  if (requireTls) {
    return {
      iceServers: [],
      requireTls,
      technicalLogsEnabled,
      error: "Защищённые звонки требуют HTTPS/WSS и собственный TURN/STUN."
    };
  }

  return {
    iceServers: DEV_RTC_FALLBACK,
    requireTls,
    technicalLogsEnabled,
    error: null
  };
}

function isSecureForwardedProto(value: string | string[] | undefined): boolean {
  if (!value) {
    return false;
  }

  const protocols = Array.isArray(value) ? value : value.split(",");
  return protocols.some((protocol) => {
    const normalized = protocol.trim().toLowerCase();
    return normalized === "https" || normalized === "wss";
  });
}

function isRequestSecure(request: FastifyRequest): boolean {
  return (
    request.protocol === "https" ||
    isSecureForwardedProto(request.headers["x-forwarded-proto"]) ||
    Boolean((request.raw.socket as { encrypted?: boolean }).encrypted)
  );
}

function isSocketSecure(socket: SocketIOSocket): boolean {
  return (
    isSecureForwardedProto(socket.handshake.headers["x-forwarded-proto"]) ||
    Boolean((socket.request.socket as { encrypted?: boolean }).encrypted)
  );
}

export interface CreateMessengerAppOptions {
  dbPath?: string;
  uploadsDir?: string;
  cleanupIntervalMs?: number;
  now?: () => Date;
  https?: {
    key: Buffer;
    cert: Buffer;
  };
}

export async function createMessengerApp(options: CreateMessengerAppOptions = {}) {
  const now = options.now ?? (() => new Date());
  const rootDir = resolve(process.cwd());
  const uploadsDir = options.uploadsDir ?? join(rootDir, "uploads");
  const dbPath = options.dbPath ?? join(rootDir, "messenger.sqlite");
  const app = Fastify({
    logger: false,
    trustProxy: true,
    ...(options.https ? { https: options.https } : {})
  });
  const db = new MessengerDatabase(dbPath);
  const io = new SocketIOServer(app.server, {
    pingInterval: 500,
    pingTimeout: 5_000,
    cors: {
      origin: true,
      credentials: true
    }
  });

  const onlineUsersBySpace = new Map<number, Map<string, Set<string>>>();
  const socketsByUserId = new Map<string, Set<string>>();
  const activeCallsById = new Map<string, ActiveCallState>();
  const activeCallIdByUserId = new Map<string, string>();
  const rtcConfig = resolveRtcConfig();
  const rtcIceServers = rtcConfig.iceServers;
  await mkdir(uploadsDir, { recursive: true });

  await app.register(cookie);
  await app.register(multipart, {
    attachFieldsToBody: false,
    limits: {
      files: 1,
      fileSize: MAX_UPLOAD_BYTES
    }
  });

  const clientDistDir = resolve(rootDir, "dist/client");
  if (existsSync(clientDistDir)) {
    await app.register(fastifyStatic, {
      root: clientDistDir,
      prefix: "/"
    });
  }

  function getNowIso(): string {
    return toIso(now());
  }

  function setSessionCookie(reply: FastifyReply, rawToken: string, expiresAt: string): void {
    reply.setCookie(SESSION_COOKIE_NAME, rawToken, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      expires: new Date(expiresAt)
    });
  }

  async function buildAuthPayload(session: SessionContext): Promise<AuthResponse> {
    return {
      user: session.user,
      space: session.space,
      users: db.listUsers(session.space.id),
      contactIds: db.listContactIds(session.user.id),
      incomingFriendRequests: db.listIncomingFriendRequests(session.user.id),
      outgoingFriendRequests: db.listOutgoingFriendRequests(session.user.id),
      onlineUserIds: getOnlineUserIds(session.space.id)
    };
  }

  async function requireSession(request: FastifyRequest, reply: FastifyReply): Promise<SessionContext | null> {
    const rawToken = request.cookies[SESSION_COOKIE_NAME];
    if (!rawToken) {
      reply.code(401).send({ error: "Требуется вход" });
      return null;
    }

    const session = db.getSessionByTokenHash(hashToken(rawToken), getNowIso());
    if (!session) {
      reply.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
      reply.code(401).send({ error: "Сессия истекла" });
      return null;
    }

    db.touchUser(session.user.id, getNowIso());
    session.user.lastSeenAt = getNowIso();
    return session;
  }

  function getOnlineUserIds(spaceId: number): string[] {
    const entries = onlineUsersBySpace.get(spaceId);
    if (!entries) {
      return [];
    }
    return [...entries.entries()]
      .filter(([, socketIds]) => socketIds.size > 0)
      .map(([userId]) => userId)
      .sort();
  }

  function updatePresenceSocket(spaceId: number, userId: string, socketId: string, isOnline: boolean): void {
    const before = getOnlineUserIds(spaceId).join("|");
    const map = onlineUsersBySpace.get(spaceId) ?? new Map<string, Set<string>>();
    const socketIds = map.get(userId) ?? new Set<string>();

    if (isOnline) {
      socketIds.add(socketId);
      map.set(userId, socketIds);
    } else {
      socketIds.delete(socketId);
      if (socketIds.size === 0) {
        map.delete(userId);
      } else {
        map.set(userId, socketIds);
      }
    }

    if (map.size === 0) {
      onlineUsersBySpace.delete(spaceId);
    } else {
      onlineUsersBySpace.set(spaceId, map);
    }

    const after = getOnlineUserIds(spaceId).join("|");
    if (before === after) {
      return;
    }

    const payload: SocketPresencePayload = {
      onlineUserIds: getOnlineUserIds(spaceId)
    };
    io.to(`space:${spaceId}`).emit("presence:update", payload);
  }

  function registerSocket(userId: string, socketId: string): void {
    const sockets = socketsByUserId.get(userId) ?? new Set<string>();
    sockets.add(socketId);
    socketsByUserId.set(userId, sockets);
  }

  function unregisterSocket(userId: string, socketId: string): number {
    const sockets = socketsByUserId.get(userId);
    if (!sockets) {
      return 0;
    }

    sockets.delete(socketId);
    if (sockets.size === 0) {
      socketsByUserId.delete(userId);
      return 0;
    }

    return sockets.size;
  }

  function emitToUser(userId: string, event: string, payload: unknown): void {
    const socketIds = socketsByUserId.get(userId);
    if (!socketIds) {
      return;
    }

    for (const socketId of socketIds) {
      io.to(socketId).emit(event, payload);
    }
  }

  function getActiveCallForUser(userId: string): ActiveCallState | null {
    const callId = activeCallIdByUserId.get(userId);
    return callId ? activeCallsById.get(callId) ?? null : null;
  }

  function getCallAvailabilityError(isSecureTransport: boolean): string | null {
    if (rtcConfig.error) {
      return rtcConfig.error;
    }

    if (rtcConfig.requireTls && !isSecureTransport) {
      return "Защищённые звонки доступны только через HTTPS/WSS.";
    }

    return null;
  }

  function logCallEvent(
    event: "call_started" | "call_accepted" | "call_failed" | "call_ended",
    payload: {
      callId: string;
      status?: ActiveCallState["status"];
      reason?: CallEndedPayload["reason"] | CallBusyPayload["reason"] | "invalid";
    }
  ): void {
    if (!rtcConfig.technicalLogsEnabled) {
      return;
    }

    app.log.info({
      event,
      callId: payload.callId,
      status: payload.status,
      reason: payload.reason
    });
  }

  function clearCallState(callId: string): ActiveCallState | null {
    const activeCall = activeCallsById.get(callId);
    if (!activeCall) {
      return null;
    }

    if (activeCall.timeoutHandle) {
      clearTimeout(activeCall.timeoutHandle);
    }

    activeCallsById.delete(callId);
    activeCallIdByUserId.delete(activeCall.callerUserId);
    activeCallIdByUserId.delete(activeCall.calleeUserId);
    return activeCall;
  }

  function hasValidDirectCallAccess(roomId: string, callerUserId: string, calleeUserId: string): boolean {
    const peer = db.findDirectRoomPeer(roomId, callerUserId);
    return Boolean(peer && peer.id === calleeUserId);
  }

  async function consumeUpload(filePart: MultipartFile): Promise<PendingUpload> {
    const mimeType = filePart.mimetype;
    if (!isAllowedAttachmentMimeType(mimeType)) {
      filePart.file.resume();
      throw statusError(400, "Можно отправлять фото, видео, голосовые, PDF и текстовые файлы до 12 МБ");
    }

    const attachmentId = newId();
    const safeFilename = sanitizeFilename(filePart.filename ?? "image");
    const extension = extname(safeFilename) || ".bin";
    const relativePath = `${attachmentId}${extension}`;
    const absolutePath = join(uploadsDir, relativePath);

    await mkdir(dirname(absolutePath), { recursive: true });
    await pipeline(filePart.file, createWriteStream(absolutePath));

    if (filePart.file.truncated) {
      await rm(absolutePath, { force: true });
      throw statusError(400, "Файл слишком большой");
    }

    const fileStats = await stat(absolutePath);

    return {
      attachmentId,
      storagePath: absolutePath,
      mimeType,
      originalName: safeFilename,
      sizeBytes: fileStats.size
    };
  }

  async function extractMessageInput(request: FastifyRequest): Promise<{ text: string; upload: PendingUpload | null }> {
    if (request.isMultipart()) {
      let text = "";
      let upload: PendingUpload | null = null;

      for await (const part of request.parts()) {
        if (part.type === "file") {
          upload = await consumeUpload(part);
        } else if (part.fieldname === "text") {
          text = sanitizeText(String(part.value ?? ""));
        }
      }

      return { text, upload };
    }

    const parsed = messageBodySchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      throw statusError(400, "Некорректное сообщение");
    }

    return {
      text: sanitizeText(parsed.data.text),
      upload: null
    };
  }

  async function cleanupExpiredData(): Promise<CleanupResult[]> {
    const results = db.cleanupExpiredMessages(getNowIso());
    for (const item of results) {
      if (item.storagePath) {
        await rm(item.storagePath, { force: true });
      }
      const payload: SocketMessageExpiredPayload = {
        roomId: item.roomId,
        messageId: item.messageId
      };
      io.to(item.roomId).emit("message:expire", payload);
    }
    return results;
  }

  const cleanupTimer = setInterval(() => {
    cleanupExpiredData().catch(() => {
      // Intentionally silent: cleanup failure should not crash the demo server.
    });
  }, options.cleanupIntervalMs ?? 10_000);

  app.get("/api/bootstrap", async () => {
    const payload: BootstrapStatusResponse = {
      bootstrapped: Boolean(db.getSpace()),
      space: db.getSpace()
    };
    return payload;
  });

  app.post("/api/bootstrap", async (request, reply) => {
    if (db.getSpace()) {
      return reply.code(409).send({ error: "Семейное пространство уже создано" });
    }

    const parsed = bootstrapSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Проверьте название пространства и TTL" });
    }

    const data = parsed.data;
    const createdAt = getNowIso();
    const space = db.bootstrapSpace({
      spaceName: data.name.trim(),
      familyCodeHash: await argon2.hash(newId()),
      messageTtlHours: data.messageTtlHours,
      createdAt,
      generalRoomId: newId()
    });

    return reply.code(201).send({
      bootstrapped: true,
      space
    } satisfies BootstrapStatusResponse);
  });

  app.post("/api/auth/register", async (request, reply) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Проверьте ник и пароль" });
    }

    const space = db.getSpaceRow();
    if (!space) {
      return reply.code(400).send({ error: "Сначала создайте семейное пространство" });
    }

    const nickname = sanitizeNickname(parsed.data.nickname);
    if (!nickname) {
      return reply.code(400).send({ error: "Ник не может быть пустым" });
    }

    if (db.findUserByNickname(space.id, nickname)) {
      return reply.code(409).send({ error: "Такой ник уже занят" });
    }

    const createdAt = getNowIso();
    const user = db.createUser({
      id: newId(),
      spaceId: space.id,
      nickname,
      passwordHash: await argon2.hash(parsed.data.password),
      createdAt
    });
    db.repairBootstrapCreator(user.id);
    db.touchUser(user.id, createdAt);

    const rawToken = nanoid(32);
    const expiresAt = new Date(now().getTime() + SESSION_TTL_MS).toISOString();
    db.createSession({
      id: newId(),
      userId: user.id,
      tokenHash: hashToken(rawToken),
      expiresAt,
      createdAt
    });
    setSessionCookie(reply, rawToken, expiresAt);

    const payload = await buildAuthPayload({
      sessionId: newId(),
      user,
      space: {
        id: space.id,
        name: space.name,
        messageTtlHours: space.messageTtlHours
      }
    });
    return reply.code(201).send(payload);
  });

  app.post("/api/auth/login", async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Проверьте ник и пароль" });
    }

    const space = db.getSpaceRow();
    if (!space) {
      return reply.code(400).send({ error: "Сначала создайте семейное пространство" });
    }

    const user = db.findUserByNickname(space.id, sanitizeNickname(parsed.data.nickname));
    if (!user || !(await argon2.verify(user.passwordHash, parsed.data.password))) {
      return reply.code(401).send({ error: "Неверный ник или пароль" });
    }

    const touchedAt = getNowIso();
    db.touchUser(user.id, touchedAt);

    const rawToken = nanoid(32);
    const expiresAt = new Date(now().getTime() + SESSION_TTL_MS).toISOString();
    db.createSession({
      id: newId(),
      userId: user.id,
      tokenHash: hashToken(rawToken),
      expiresAt,
      createdAt: touchedAt
    });
    setSessionCookie(reply, rawToken, expiresAt);

    const payload = await buildAuthPayload({
      sessionId: newId(),
      user: {
        id: user.id,
        publicId: user.publicId,
        nickname: user.nickname,
        about: user.about,
        lastSeenAt: touchedAt
      },
      space: {
        id: space.id,
        name: space.name,
        messageTtlHours: space.messageTtlHours
      }
    });
    return reply.send(payload);
  });

  app.post("/api/auth/logout", async (request, reply) => {
    const rawToken = request.cookies[SESSION_COOKIE_NAME];
    if (rawToken) {
      db.deleteSessionByTokenHash(hashToken(rawToken));
    }
    reply.clearCookie(SESSION_COOKIE_NAME, { path: "/" });
    return { ok: true };
  });

  app.get("/api/me", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }
    return buildAuthPayload(session);
  });

  app.patch("/api/me/profile", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const parsed = profileUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Проверьте имя профиля и описание" });
    }

    const data = parsed.data satisfies ProfileUpdateRequest;
    const nickname = sanitizeNickname(data.nickname);
    if (!nickname) {
      return reply.code(400).send({ error: "Имя профиля не может быть пустым" });
    }

    const existingUser = db.findUserByNickname(session.space.id, nickname);
    if (existingUser && existingUser.id !== session.user.id) {
      return reply.code(409).send({ error: "Такой ник уже занят" });
    }

    const updatedAt = getNowIso();
    const user = db.updateUserProfile({
      userId: session.user.id,
      nickname,
      about: sanitizeText(data.about).slice(0, 160),
      updatedAt
    });

    return reply.send(
      await buildAuthPayload({
        ...session,
        user
      })
    );
  });

  app.get("/api/call-config", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const callAvailabilityError = getCallAvailabilityError(isRequestSecure(request));
    if (callAvailabilityError) {
      return reply.code(rtcConfig.requireTls ? 426 : 503).send({ error: callAvailabilityError });
    }

    return {
      iceServers: rtcIceServers
    } satisfies CallConfigResponse;
  });

  app.get("/api/push/status", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    return {
      enabled: true,
      registrations: db.listPushRegistrations(session.user.id)
    } satisfies PushStatusResponse;
  });

  app.post("/api/push/register", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const parsed = pushRegistrationSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Проверьте push-токен и платформу устройства" });
    }

    const data = parsed.data satisfies PushRegistrationRequest;
    db.registerPushToken({
      userId: session.user.id,
      token: data.token.trim(),
      platform: data.platform,
      appVersion: data.appVersion?.trim() || null,
      deviceName: sanitizeText(data.deviceName ?? "").slice(0, 120) || null,
      registeredAt: getNowIso()
    });

    return reply.code(201).send({
      enabled: true,
      registrations: db.listPushRegistrations(session.user.id)
    } satisfies PushStatusResponse);
  });

  app.post("/api/push/unregister", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const parsed = pushUnregisterSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Укажите push-токен устройства" });
    }

    db.unregisterPushToken(session.user.id, parsed.data.token.trim());

    return reply.send({
      enabled: true,
      registrations: db.listPushRegistrations(session.user.id)
    } satisfies PushStatusResponse);
  });

  app.get("/api/users/by-public-id/:publicId", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const publicId = String((request.params as { publicId: string }).publicId).trim().toUpperCase();
    if (!publicId) {
      return reply.code(400).send({ error: "Укажите friend ID" });
    }

    const user = db.findUserByPublicId(session.space.id, publicId);
    const pendingRequest = user ? db.getPendingFriendRequestBetween(session.user.id, user.id) : null;
    const payload: FriendLookupResponse = {
      user: user && user.id !== session.user.id ? user : null,
      isContact: user ? db.areContacts(session.user.id, user.id) : false,
      hasIncomingRequest: pendingRequest ? pendingRequest.requesterUserId === user?.id : false,
      hasOutgoingRequest: pendingRequest ? pendingRequest.requesterUserId === session.user.id : false
    };

    return payload;
  });

  app.get("/api/rooms", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    return {
      rooms: db.listRoomsForUser(session.user.id, getNowIso())
    } satisfies RoomsResponse;
  });

  app.post("/api/rooms", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const parsed = roomCreateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Укажите название комнаты и участников" });
    }

    const data = parsed.data satisfies RoomCreateRequest;
    const title = sanitizeRoomTitle(data.title);
    if (!title) {
      return reply.code(400).send({ error: "Название комнаты пустое" });
    }

    const room = db.createRoom({
      id: newId(),
      spaceId: session.space.id,
      title,
      createdBy: session.user.id,
      createdAt: getNowIso()
    });

    return reply.code(201).send(room);
  });

  app.post("/api/rooms/join", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const parsed = roomJoinSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Укажите корректный ключ комнаты" });
    }

    const data = parsed.data satisfies RoomJoinRequest;
    const room = db.joinRoomByKey({
      spaceId: session.space.id,
      userId: session.user.id,
      joinKey: data.joinKey.trim().toUpperCase(),
      joinedAt: getNowIso()
    });

    if (!room) {
      return reply.code(404).send({ error: "Комната с таким ключом не найдена" });
    }

    return reply.code(201).send(room);
  });

  app.patch("/api/rooms/:roomId/members/:userId/role", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const roomId = String((request.params as { roomId: string }).roomId);
    const userId = String((request.params as { userId: string }).userId);
    if (!db.canAccessRoom(roomId, session.user.id)) {
      return reply.code(403).send({ error: "Нет доступа к этой комнате" });
    }

    const parsed = roomMemberRoleUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Укажите корректную роль" });
    }

    const data = parsed.data satisfies RoomMemberRoleUpdateRequest;
    const updated = db.updateRoomMemberRole({
      roomId,
      actorUserId: session.user.id,
      targetUserId: userId,
      role: data.role,
      nowIso: getNowIso()
    });

    if (!updated) {
      return reply.code(403).send({ error: "Нельзя изменить эту роль" });
    }

    const room = db.listRoomsForUser(session.user.id, getNowIso()).find((entry) => entry.id === roomId);
    if (!room) {
      return reply.code(404).send({ error: "Комната не найдена" });
    }

    return reply.send(room);
  });

  app.delete("/api/rooms/:roomId/members/:userId", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const roomId = String((request.params as { roomId: string }).roomId);
    const userId = String((request.params as { userId: string }).userId);
    if (!db.canAccessRoom(roomId, session.user.id)) {
      return reply.code(403).send({ error: "Нет доступа к этой комнате" });
    }

    const removed = db.removeRoomMember({
      roomId,
      actorUserId: session.user.id,
      targetUserId: userId
    });

    if (!removed) {
      return reply.code(403).send({ error: "Нельзя удалить этого участника" });
    }

    return reply.send({ ok: true });
  });

  app.post("/api/direct-rooms", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const parsed = directRoomCreateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Нужно выбрать контакт" });
    }

    const data = parsed.data satisfies DirectRoomCreateRequest;
    if (data.userId === session.user.id) {
      return reply.code(400).send({ error: "Нельзя создать личный чат с собой" });
    }

    const targetUser = db.findUserByIdInSpace(session.space.id, data.userId);
    if (!targetUser) {
      return reply.code(404).send({ error: "Контакт не найден" });
    }

    if (!db.areContacts(session.user.id, data.userId)) {
      return reply.code(403).send({ error: "Сначала добавьте пользователя в контакты" });
    }

    const room = db.createOrGetDirectRoom({
      id: newId(),
      spaceId: session.space.id,
      createdBy: session.user.id,
      otherUserId: data.userId,
      createdAt: getNowIso()
    });

    return reply.code(201).send(room);
  });

  app.post("/api/contacts", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const parsed = contactCreateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Нужно выбрать аккаунт для добавления" });
    }

    const data = parsed.data satisfies ContactCreateRequest;
    if (data.userId === session.user.id) {
      return reply.code(400).send({ error: "Нельзя добавить себя в контакты" });
    }

    const targetUser = db.findUserByIdInSpace(session.space.id, data.userId);
    if (!targetUser) {
      return reply.code(404).send({ error: "Пользователь не найден" });
    }

    db.addContactPair({
      userId: session.user.id,
      contactUserId: data.userId,
      createdAt: getNowIso()
    });

    return reply.code(201).send(await buildAuthPayload(session));
  });

  app.post("/api/friend-requests", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const parsed = friendRequestCreateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Укажите корректный friend ID" });
    }

    const data = parsed.data satisfies FriendRequestCreateRequest;
    const targetUser = db.findUserByPublicId(session.space.id, data.publicId.toUpperCase());
    if (!targetUser || targetUser.id === session.user.id) {
      return reply.code(404).send({ error: "Пользователь с таким friend ID не найден" });
    }

    if (db.areContacts(session.user.id, targetUser.id)) {
      return reply.code(409).send({ error: "Этот пользователь уже есть в контактах" });
    }

    const pending = db.getPendingFriendRequestBetween(session.user.id, targetUser.id);
    if (pending) {
      if (pending.requesterUserId === targetUser.id) {
        return reply.code(409).send({ error: "У вас уже есть входящий запрос от этого пользователя" });
      }

      return reply.code(409).send({ error: "Запрос этому пользователю уже отправлен" });
    }

    db.createFriendRequest({
      id: newId(),
      requesterUserId: session.user.id,
      targetUserId: targetUser.id,
      createdAt: getNowIso()
    });

    return reply.code(201).send(await buildAuthPayload(session));
  });

  app.post("/api/friend-requests/:requestId/accept", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const requestId = String((request.params as { requestId: string }).requestId);
    const accepted = db.acceptFriendRequest(requestId, session.user.id, getNowIso());
    if (!accepted) {
      return reply.code(404).send({ error: "Запрос не найден" });
    }

    return reply.send(await buildAuthPayload(session));
  });

  app.post("/api/friend-requests/:requestId/decline", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const requestId = String((request.params as { requestId: string }).requestId);
    const declined = db.declineFriendRequest(requestId, session.user.id, getNowIso());
    if (!declined) {
      return reply.code(404).send({ error: "Запрос не найден" });
    }

    return reply.send(await buildAuthPayload(session));
  });

  app.get("/api/rooms/:roomId/messages", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const roomId = String((request.params as { roomId: string }).roomId);
    if (!db.canAccessRoom(roomId, session.user.id)) {
      return reply.code(403).send({ error: "Нет доступа к этой комнате" });
    }

    return {
      messages: db.listMessagesForRoom(roomId, getNowIso())
    };
  });

  app.post("/api/rooms/:roomId/messages", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const roomId = String((request.params as { roomId: string }).roomId);
    if (!db.canAccessRoom(roomId, session.user.id)) {
      return reply.code(403).send({ error: "Нет доступа к этой комнате" });
    }

    if (!db.canUserSendMessage(roomId, session.user.id)) {
      return reply.code(403).send({ error: "У вас роль читателя: писать в эту комнату нельзя" });
    }

    let pendingUpload: PendingUpload | null = null;
    try {
      const { text, upload } = await extractMessageInput(request);
      pendingUpload = upload;

      if (!text && !upload) {
        return reply.code(400).send({ error: "Сообщение не может быть пустым" });
      }

      const createdAt = getNowIso();
      const message = db.createMessage({
        id: newId(),
        roomId,
        authorId: session.user.id,
        authorNickname: session.user.nickname,
        text,
        createdAt,
        expiresAt: addHours(now(), session.space.messageTtlHours),
        attachment: upload
          ? {
              id: upload.attachmentId,
              storagePath: upload.storagePath,
              mimeType: upload.mimeType,
              sizeBytes: upload.sizeBytes,
              originalName: upload.originalName
            }
          : null
      });

      const payload: SocketMessageReceivedPayload = {
        roomId,
        message
      };
      io.to(roomId).emit("message:receive", payload);
      return reply.code(201).send(message);
    } catch (error) {
      if (pendingUpload?.storagePath) {
        await rm(pendingUpload.storagePath, { force: true });
      }
      throw error;
    }
  });

  app.get("/api/attachments/:attachmentId", async (request, reply) => {
    const session = await requireSession(request, reply);
    if (!session) {
      return;
    }

    const attachmentId = String((request.params as { attachmentId: string }).attachmentId);
    const attachment = db.getAttachmentForUser(attachmentId, session.user.id, getNowIso());
    if (!attachment) {
      return reply.code(404).send({ error: "Файл не найден" });
    }

    reply.header("Content-Disposition", `inline; filename="${attachment.originalName}"`);
    return reply.type(attachment.mimeType).send(createReadStream(attachment.storagePath));
  });

  if (existsSync(clientDistDir)) {
    app.setNotFoundHandler(async (request, reply) => {
      const url = request.url;
      if (url.startsWith("/api") || url.startsWith("/socket.io")) {
        return reply.code(404).send({ error: "Не найдено" });
      }
      return reply.sendFile("index.html");
    });
  }

  io.use((socket, next) => {
    const rawToken = parseCookieHeader(socket.handshake.headers.cookie)[SESSION_COOKIE_NAME];
    if (!rawToken) {
      next(new Error("unauthorized"));
      return;
    }

    const session = db.getSessionByTokenHash(hashToken(rawToken), getNowIso());
    if (!session) {
      next(new Error("unauthorized"));
      return;
    }

    socket.data.session = session;
    next();
  });

  io.on("connection", (socket) => {
    const session = socket.data.session as SessionContext;
    const roomIds = db.listRoomIdsForUser(session.user.id);
    const acknowledge = (ack: ((response: SocketAckResponse) => void) | undefined, response: SocketAckResponse) => {
      if (ack) {
        ack(response);
      }
    };

    registerSocket(session.user.id, socket.id);

    socket.join(`space:${session.space.id}`);
    for (const roomId of roomIds) {
      socket.join(roomId);
    }

    db.touchUser(session.user.id, getNowIso());
    socket.emit("presence:update", {
      onlineUserIds: getOnlineUserIds(session.space.id)
    } satisfies SocketPresencePayload);

    socket.on("presence:open", () => {
      updatePresenceSocket(session.space.id, session.user.id, socket.id, true);
    });

    socket.on("presence:closed", () => {
      updatePresenceSocket(session.space.id, session.user.id, socket.id, false);
    });

    socket.on("room:join", (roomId: string) => {
      if (db.canAccessRoom(roomId, session.user.id)) {
        socket.join(roomId);
      }
    });

    socket.on("message:create", (roomId: string) => {
      if (db.canAccessRoom(roomId, session.user.id)) {
        socket.join(roomId);
      }
    });

    socket.on(
      "call:offer",
      (
        payload: CallOfferPayload,
        ack?: (response: SocketAckResponse) => void
      ) => {
        const callAvailabilityError = getCallAvailabilityError(isSocketSecure(socket));
        if (callAvailabilityError) {
          acknowledge(ack, { ok: false, error: callAvailabilityError, code: "unavailable" });
          return;
        }

        if (activeCallsById.has(payload.callId)) {
          acknowledge(ack, { ok: false, error: "Вызов с таким идентификатором уже существует", code: "invalid" });
          return;
        }

        const targetUser = db.findUserByIdInSpace(session.space.id, payload.calleeUserId);
        if (!targetUser || targetUser.id === session.user.id) {
          acknowledge(ack, { ok: false, error: "Собеседник не найден", code: "not-found" });
          return;
        }

        if (getActiveCallForUser(session.user.id)) {
          const busyPayload: CallBusyPayload = {
            callId: payload.callId,
            roomId: payload.roomId,
            reason: "busy"
          };
          socket.emit("call:busy", busyPayload);
          logCallEvent("call_failed", {
            callId: payload.callId,
            reason: "busy"
          });
          acknowledge(ack, { ok: false, error: "Вы уже в звонке", code: "busy" });
          return;
        }

        if (getActiveCallForUser(targetUser.id)) {
          const busyPayload: CallBusyPayload = {
            callId: payload.callId,
            roomId: payload.roomId,
            reason: "busy"
          };
          socket.emit("call:busy", busyPayload);
          logCallEvent("call_failed", {
            callId: payload.callId,
            reason: "busy"
          });
          acknowledge(ack, { ok: false, error: "Собеседник уже в звонке", code: "busy" });
          return;
        }

        if (!db.areContacts(session.user.id, targetUser.id) || !hasValidDirectCallAccess(payload.roomId, session.user.id, targetUser.id)) {
          acknowledge(ack, {
            ok: false,
            error: "Звонки доступны только между контактами в личном чате",
            code: "forbidden"
          });
          return;
        }

        const timeoutHandle = setTimeout(() => {
          const timedOutCall = clearCallState(payload.callId);
          if (!timedOutCall || timedOutCall.status !== "ringing") {
            return;
          }

          logCallEvent("call_failed", {
            callId: timedOutCall.id,
            status: timedOutCall.status,
            reason: "timeout"
          });

          const timeoutPayload: CallEndedPayload = {
            callId: timedOutCall.id,
            roomId: timedOutCall.roomId,
            reason: "timeout"
          };
          emitToUser(timedOutCall.callerUserId, "call:timeout", timeoutPayload);
          emitToUser(timedOutCall.calleeUserId, "call:timeout", timeoutPayload);
        }, 30_000);

        activeCallsById.set(payload.callId, {
          id: payload.callId,
          roomId: payload.roomId,
          callerUserId: session.user.id,
          calleeUserId: targetUser.id,
          status: "ringing",
          timeoutHandle
        });
        activeCallIdByUserId.set(session.user.id, payload.callId);
        activeCallIdByUserId.set(targetUser.id, payload.callId);
        logCallEvent("call_started", {
          callId: payload.callId,
          status: "ringing"
        });

        const incomingPayload: IncomingCallPayload = {
          callId: payload.callId,
          roomId: payload.roomId,
          caller: session.user,
          offer: payload.offer
        };
        emitToUser(targetUser.id, "call:offer", incomingPayload);
        acknowledge(ack, { ok: true });
      }
    );

    socket.on(
      "call:answer",
      (
        payload: CallAnswerPayload,
        ack?: (response: SocketAckResponse) => void
      ) => {
        const callAvailabilityError = getCallAvailabilityError(isSocketSecure(socket));
        if (callAvailabilityError) {
          acknowledge(ack, { ok: false, error: callAvailabilityError, code: "unavailable" });
          return;
        }

        const activeCall = activeCallsById.get(payload.callId);
        if (!activeCall || activeCall.calleeUserId !== session.user.id || activeCall.roomId !== payload.roomId) {
          acknowledge(ack, { ok: false, error: "Вызов уже недоступен", code: "not-found" });
          return;
        }

        if (activeCall.status !== "ringing") {
          acknowledge(ack, { ok: false, error: "Ответ уже получен", code: "invalid" });
          return;
        }

        activeCall.status = "active";
        if (activeCall.timeoutHandle) {
          clearTimeout(activeCall.timeoutHandle);
          activeCall.timeoutHandle = null;
        }

        logCallEvent("call_accepted", {
          callId: payload.callId,
          status: "active"
        });
        emitToUser(activeCall.callerUserId, "call:answer", payload);
        acknowledge(ack, { ok: true });
      }
    );

    socket.on(
      "call:ice-candidate",
      (
        payload: CallIceCandidatePayload,
        ack?: (response: SocketAckResponse) => void
      ) => {
        const callAvailabilityError = getCallAvailabilityError(isSocketSecure(socket));
        if (callAvailabilityError) {
          acknowledge(ack, { ok: false, error: callAvailabilityError, code: "unavailable" });
          return;
        }

        const activeCall = activeCallsById.get(payload.callId);
        if (!activeCall || activeCall.roomId !== payload.roomId) {
          acknowledge(ack, { ok: false, error: "Вызов уже завершён", code: "not-found" });
          return;
        }

        if (session.user.id !== activeCall.callerUserId && session.user.id !== activeCall.calleeUserId) {
          acknowledge(ack, { ok: false, error: "Нет доступа к вызову", code: "forbidden" });
          return;
        }

        const peerUserId =
          session.user.id === activeCall.callerUserId ? activeCall.calleeUserId : activeCall.callerUserId;
        emitToUser(peerUserId, "call:ice-candidate", payload);
        acknowledge(ack, { ok: true });
      }
    );

    socket.on(
      "call:decline",
      (
        payload: { callId: string; roomId: string },
        ack?: (response: SocketAckResponse) => void
      ) => {
        const callAvailabilityError = getCallAvailabilityError(isSocketSecure(socket));
        if (callAvailabilityError) {
          acknowledge(ack, { ok: false, error: callAvailabilityError, code: "unavailable" });
          return;
        }

        const activeCall = activeCallsById.get(payload.callId);
        if (!activeCall || activeCall.calleeUserId !== session.user.id || activeCall.roomId !== payload.roomId) {
          acknowledge(ack, { ok: false, error: "Вызов уже закрыт", code: "not-found" });
          return;
        }

        if (activeCall.status !== "ringing") {
          acknowledge(ack, { ok: false, error: "Нельзя отклонить уже принятый звонок", code: "invalid" });
          return;
        }

        clearCallState(payload.callId);
        logCallEvent("call_ended", {
          callId: payload.callId,
          status: activeCall.status,
          reason: "decline"
        });
        const endedPayload: CallEndedPayload = {
          callId: payload.callId,
          roomId: payload.roomId,
          reason: "decline"
        };
        emitToUser(activeCall.callerUserId, "call:decline", endedPayload);
        acknowledge(ack, { ok: true });
      }
    );

    socket.on(
      "call:hangup",
      (
        payload: { callId: string; roomId: string },
        ack?: (response: SocketAckResponse) => void
      ) => {
        const callAvailabilityError = getCallAvailabilityError(isSocketSecure(socket));
        if (callAvailabilityError) {
          acknowledge(ack, { ok: false, error: callAvailabilityError, code: "unavailable" });
          return;
        }

        const activeCall = activeCallsById.get(payload.callId);
        if (!activeCall || activeCall.roomId !== payload.roomId) {
          acknowledge(ack, { ok: false, error: "Вызов уже завершён", code: "not-found" });
          return;
        }

        if (session.user.id !== activeCall.callerUserId && session.user.id !== activeCall.calleeUserId) {
          acknowledge(ack, { ok: false, error: "Нет доступа к вызову", code: "forbidden" });
          return;
        }

        clearCallState(payload.callId);
        logCallEvent("call_ended", {
          callId: payload.callId,
          status: activeCall.status,
          reason: "hangup"
        });
        const peerUserId =
          session.user.id === activeCall.callerUserId ? activeCall.calleeUserId : activeCall.callerUserId;
        const endedPayload: CallEndedPayload = {
          callId: payload.callId,
          roomId: payload.roomId,
          reason: "hangup"
        };
        emitToUser(peerUserId, "call:hangup", endedPayload);
        acknowledge(ack, { ok: true });
      }
    );

    socket.on("disconnect", () => {
      const remainingSockets = unregisterSocket(session.user.id, socket.id);
      const activeCall = getActiveCallForUser(session.user.id);
      if (remainingSockets === 0 && activeCall) {
        clearCallState(activeCall.id);
        logCallEvent("call_failed", {
          callId: activeCall.id,
          status: activeCall.status,
          reason: "unavailable"
        });
        const peerUserId =
          session.user.id === activeCall.callerUserId ? activeCall.calleeUserId : activeCall.callerUserId;
        const endedPayload: CallEndedPayload = {
          callId: activeCall.id,
          roomId: activeCall.roomId,
          reason: "unavailable"
        };
        emitToUser(peerUserId, "call:hangup", endedPayload);
      }

      updatePresenceSocket(session.space.id, session.user.id, socket.id, false);
    });
  });

  app.addHook("onClose", async () => {
    clearInterval(cleanupTimer);
    for (const activeCall of activeCallsById.values()) {
      if (activeCall.timeoutHandle) {
        clearTimeout(activeCall.timeoutHandle);
      }
    }
    activeCallsById.clear();
    activeCallIdByUserId.clear();
    await io.close();
    db.close();
  });

  return {
    app,
    cleanupExpiredData
  };
}
