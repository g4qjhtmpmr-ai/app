import { randomBytes } from "node:crypto";

import Database from "better-sqlite3";
import type { Database as DatabaseType } from "better-sqlite3";

import type {
  AttachmentView,
  FriendRequestView,
  MessageView,
  MobilePlatform,
  RoomMemberRole,
  RoomMemberView,
  RoomSummary,
  SpaceView,
  PushRegistrationStatus,
  UserView
} from "../shared.js";

export interface AttachmentInsert {
  id: string;
  storagePath: string;
  mimeType: string;
  sizeBytes: number;
  originalName: string;
}

export interface CleanupResult {
  roomId: string;
  messageId: string;
  storagePath: string | null;
}

export interface SessionContext {
  sessionId: string;
  user: UserView;
  space: SpaceView;
}

type MessageRow = {
  id: string;
  room_id: string;
  author_id: string;
  author_nickname: string;
  text: string;
  created_at: string;
  expires_at: string;
  attachment_id: string | null;
  mime_type: string | null;
  size_bytes: number | null;
  original_name: string | null;
};

export class MessengerDatabase {
  private readonly db: DatabaseType;

  public constructor(filename: string) {
    this.db = new Database(filename);
    this.db.pragma("foreign_keys = ON");
    this.init();
  }

  private init(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS spaces (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        name TEXT NOT NULL,
        family_code_hash TEXT NOT NULL,
        message_ttl_hours INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        space_id INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
        nickname TEXT NOT NULL,
        about_text TEXT NOT NULL DEFAULT '',
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );

      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_space_nickname
      ON users (space_id, lower(nickname));

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS contacts (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        contact_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        PRIMARY KEY (user_id, contact_user_id),
        CHECK (user_id <> contact_user_id)
      );

      CREATE TABLE IF NOT EXISTS friend_requests (
        id TEXT PRIMARY KEY,
        requester_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        target_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        pair_key TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        responded_at TEXT,
        CHECK (requester_user_id <> target_user_id)
      );

      CREATE TABLE IF NOT EXISTS rooms (
        id TEXT PRIMARY KEY,
        space_id INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        created_by TEXT NOT NULL,
        is_general INTEGER NOT NULL DEFAULT 0,
        is_direct INTEGER NOT NULL DEFAULT 0,
        direct_pair_key TEXT,
        join_key TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS room_members (
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL DEFAULT 'basic',
        joined_at TEXT NOT NULL,
        PRIMARY KEY (room_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_messages_room_created
      ON messages (room_id, created_at DESC);

      CREATE INDEX IF NOT EXISTS idx_messages_expires_at
      ON messages (expires_at);

      CREATE TABLE IF NOT EXISTS attachments (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
        storage_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        original_name TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS push_registrations (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token TEXT NOT NULL PRIMARY KEY,
        platform TEXT NOT NULL,
        device_name TEXT,
        app_version TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    this.ensureUserColumns();
    this.ensureRoomColumns();
    this.ensureRoomMemberColumns();
    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_rooms_direct_pair
      ON rooms (space_id, direct_pair_key)
      WHERE direct_pair_key IS NOT NULL;

      CREATE UNIQUE INDEX IF NOT EXISTS idx_rooms_join_key
      ON rooms (join_key)
      WHERE join_key IS NOT NULL;

      CREATE UNIQUE INDEX IF NOT EXISTS idx_friend_requests_pending_pair
      ON friend_requests (pair_key)
      WHERE status = 'pending';
    `);
  }

  private ensureUserColumns(): void {
    const columns = this.db.prepare(`PRAGMA table_info(users)`).all() as Array<{ name: string }>;
    const existing = new Set(columns.map((column) => column.name));

    if (!existing.has("public_id")) {
      this.db.exec(`ALTER TABLE users ADD COLUMN public_id TEXT`);
    }

    if (!existing.has("about_text")) {
      this.db.exec(`ALTER TABLE users ADD COLUMN about_text TEXT NOT NULL DEFAULT ''`);
    }

    const rows = this.db
      .prepare(
        `SELECT id
         FROM users
         WHERE public_id IS NULL OR trim(public_id) = ''`
      )
      .all() as Array<{ id: string }>;

    const updatePublicId = this.db.prepare(`UPDATE users SET public_id = ? WHERE id = ?`);
    for (const row of rows) {
      updatePublicId.run(this.generatePublicId(), row.id);
    }

    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_public_id
      ON users (public_id)
    `);
  }

  private ensureRoomColumns(): void {
    const columns = this.db.prepare(`PRAGMA table_info(rooms)`).all() as Array<{ name: string }>;
    const existing = new Set(columns.map((column) => column.name));

    if (!existing.has("is_direct")) {
      this.db.exec(`ALTER TABLE rooms ADD COLUMN is_direct INTEGER NOT NULL DEFAULT 0`);
    }

    if (!existing.has("direct_pair_key")) {
      this.db.exec(`ALTER TABLE rooms ADD COLUMN direct_pair_key TEXT`);
    }

    if (!existing.has("join_key")) {
      this.db.exec(`ALTER TABLE rooms ADD COLUMN join_key TEXT`);
    }

    const roomsWithoutJoinKey = this.db
      .prepare(
        `SELECT id
         FROM rooms
         WHERE is_direct = 0 AND (join_key IS NULL OR trim(join_key) = '')`
      )
      .all() as Array<{ id: string }>;

    const updateJoinKey = this.db.prepare(`UPDATE rooms SET join_key = ? WHERE id = ?`);
    for (const room of roomsWithoutJoinKey) {
      updateJoinKey.run(this.generateRoomJoinKey(), room.id);
    }
  }

  private ensureRoomMemberColumns(): void {
    const columns = this.db.prepare(`PRAGMA table_info(room_members)`).all() as Array<{ name: string }>;
    const existing = new Set(columns.map((column) => column.name));

    if (!existing.has("role")) {
      this.db.exec(`ALTER TABLE room_members ADD COLUMN role TEXT NOT NULL DEFAULT 'basic'`);
    }

    this.db.exec(`
      UPDATE room_members
      SET role = 'admin'
      WHERE EXISTS (
        SELECT 1
        FROM rooms r
        WHERE r.id = room_members.room_id
          AND r.is_direct = 0
          AND r.created_by = room_members.user_id
      )
    `);

    const roomsWithoutAdmin = this.db
      .prepare(
        `SELECT rm.room_id AS roomId, rm.user_id AS userId
         FROM room_members rm
         JOIN rooms r ON r.id = rm.room_id
         WHERE r.is_direct = 0
           AND NOT EXISTS (
             SELECT 1
             FROM room_members admin_member
             WHERE admin_member.room_id = rm.room_id
               AND admin_member.role = 'admin'
           )
         ORDER BY rm.room_id ASC, rm.joined_at ASC`
      )
      .all() as Array<{ roomId: string; userId: string }>;

    const seenRoomIds = new Set<string>();
    const elevateAdmin = this.db.prepare(`UPDATE room_members SET role = 'admin' WHERE room_id = ? AND user_id = ?`);
    for (const room of roomsWithoutAdmin) {
      if (seenRoomIds.has(room.roomId)) {
        continue;
      }
      seenRoomIds.add(room.roomId);
      elevateAdmin.run(room.roomId, room.userId);
    }
  }

  private createDirectPairKey(firstUserId: string, secondUserId: string): string {
    return [firstUserId, secondUserId].sort().join("::");
  }

  private generatePublicId(): string {
    while (true) {
      const candidate = `FAM-${randomBytes(4).toString("hex").toUpperCase()}`;
      const existing = this.db
        .prepare(
          `SELECT 1
           FROM users
           WHERE public_id = ?`
        )
        .get(candidate);

      if (!existing) {
        return candidate;
      }
    }
  }

  private generateRoomJoinKey(): string {
    while (true) {
      const candidate = `ROOM-${randomBytes(4).toString("hex").toUpperCase()}`;
      const existing = this.db
        .prepare(
          `SELECT 1
           FROM rooms
           WHERE join_key = ?`
        )
        .get(candidate);

      if (!existing) {
        return candidate;
      }
    }
  }

  private createFriendRequestPairKey(firstUserId: string, secondUserId: string): string {
    return [firstUserId, secondUserId].sort().join("::");
  }

  public close(): void {
    this.db.close();
  }

  public getSpace(): SpaceView | null {
    const row = this.db
      .prepare(
        `SELECT id, name, message_ttl_hours AS messageTtlHours
         FROM spaces
         WHERE id = 1`
      )
      .get() as SpaceView | undefined;

    return row ?? null;
  }

  public getSpaceRow():
    | { id: number; name: string; familyCodeHash: string; messageTtlHours: number; createdAt: string }
    | null {
    const row = this.db
      .prepare(
        `SELECT id, name, family_code_hash AS familyCodeHash, message_ttl_hours AS messageTtlHours, created_at AS createdAt
         FROM spaces
         WHERE id = 1`
      )
      .get();

    return (row as { id: number; name: string; familyCodeHash: string; messageTtlHours: number; createdAt: string } | undefined) ?? null;
  }

  public bootstrapSpace(input: {
    spaceName: string;
    familyCodeHash: string;
    messageTtlHours: number;
    createdAt: string;
    generalRoomId: string;
    generalRoomJoinKey?: string;
  }): SpaceView {
    const insert = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO spaces (id, name, family_code_hash, message_ttl_hours, created_at)
           VALUES (1, ?, ?, ?, ?)`
        )
        .run(input.spaceName, input.familyCodeHash, input.messageTtlHours, input.createdAt);

      this.db
        .prepare(
          `INSERT INTO rooms (id, space_id, title, created_by, is_general, is_direct, direct_pair_key, join_key, created_at)
           VALUES (?, 1, 'Общая семейная комната', 'bootstrap', 1, 0, NULL, ?, ?)`
        )
        .run(input.generalRoomId, input.generalRoomJoinKey ?? this.generateRoomJoinKey(), input.createdAt);
    });

    insert();
    return {
      id: 1,
      name: input.spaceName,
      messageTtlHours: input.messageTtlHours
    };
  }

  public repairBootstrapCreator(userId: string): void {
    this.db
      .prepare(`UPDATE rooms SET created_by = ? WHERE created_by = 'bootstrap' AND is_general = 1`)
      .run(userId);
  }

  public findUserByNickname(spaceId: number, nickname: string): { id: string; publicId: string; nickname: string; about: string; passwordHash: string; lastSeenAt: string } | null {
    const row = this.db
      .prepare(
        `SELECT id, public_id AS publicId, nickname, about_text AS about, password_hash AS passwordHash, last_seen_at AS lastSeenAt
         FROM users
         WHERE space_id = ? AND lower(nickname) = lower(?)`
      )
      .get(spaceId, nickname);

    return (row as { id: string; publicId: string; nickname: string; about: string; passwordHash: string; lastSeenAt: string } | undefined) ?? null;
  }

  public createUser(input: {
    id: string;
    spaceId: number;
    nickname: string;
    passwordHash: string;
    createdAt: string;
  }): UserView {
    const insert = this.db.transaction(() => {
      const existingUsers = this.db
        .prepare(
          `SELECT COUNT(*) AS count
           FROM users
           WHERE space_id = ?`
        )
        .get(input.spaceId) as { count: number };

      this.db
        .prepare(
          `INSERT INTO users (id, public_id, space_id, nickname, password_hash, created_at, last_seen_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.id,
          this.generatePublicId(),
          input.spaceId,
          input.nickname,
          input.passwordHash,
          input.createdAt,
          input.createdAt
        );

      const generalRoom = this.db
        .prepare(`SELECT id FROM rooms WHERE space_id = ? AND is_general = 1`)
        .get(input.spaceId) as { id: string } | undefined;

      if (generalRoom && existingUsers.count === 0) {
        this.db
          .prepare(
            `INSERT INTO room_members (room_id, user_id, role, joined_at)
             VALUES (?, ?, 'admin', ?)`
          )
          .run(generalRoom.id, input.id, input.createdAt);
      }
    });

    insert();
    return {
      id: input.id,
      publicId: (this.db
        .prepare(`SELECT public_id AS publicId FROM users WHERE id = ?`)
        .get(input.id) as { publicId: string }).publicId,
      nickname: input.nickname,
      about: "",
      lastSeenAt: input.createdAt
    };
  }

  public listUsers(spaceId: number): UserView[] {
    return this.db
      .prepare(
        `SELECT id, public_id AS publicId, nickname, about_text AS about, last_seen_at AS lastSeenAt
         FROM users
         WHERE space_id = ?
         ORDER BY lower(nickname) ASC`
      )
      .all(spaceId) as UserView[];
  }

  public listContactIds(userId: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT contact_user_id AS contactUserId
         FROM contacts
         WHERE user_id = ?
         ORDER BY contact_user_id ASC`
      )
      .all(userId) as Array<{ contactUserId: string }>;

    return rows.map((row) => row.contactUserId);
  }

  public areContacts(userId: string, contactUserId: string): boolean {
    const row = this.db
      .prepare(
        `SELECT 1
         FROM contacts
         WHERE user_id = ? AND contact_user_id = ?`
      )
      .get(userId, contactUserId);

    return Boolean(row);
  }

  public addContactPair(input: {
    userId: string;
    contactUserId: string;
    createdAt: string;
  }): void {
    const insert = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO contacts (user_id, contact_user_id, created_at)
           VALUES (?, ?, ?)`
        )
        .run(input.userId, input.contactUserId, input.createdAt);

      this.db
        .prepare(
          `INSERT OR IGNORE INTO contacts (user_id, contact_user_id, created_at)
           VALUES (?, ?, ?)`
        )
        .run(input.contactUserId, input.userId, input.createdAt);
    });

    insert();
  }

  public findUserByPublicId(spaceId: number, publicId: string): UserView | null {
    const row = this.db
      .prepare(
        `SELECT id, public_id AS publicId, nickname, about_text AS about, last_seen_at AS lastSeenAt
         FROM users
         WHERE space_id = ? AND upper(public_id) = upper(?)`
      )
      .get(spaceId, publicId);

    return (row as UserView | undefined) ?? null;
  }

  public getPendingFriendRequestBetween(firstUserId: string, secondUserId: string):
    | { id: string; requesterUserId: string; targetUserId: string }
    | null {
    const row = this.db
      .prepare(
        `SELECT id, requester_user_id AS requesterUserId, target_user_id AS targetUserId
         FROM friend_requests
         WHERE pair_key = ? AND status = 'pending'`
      )
      .get(this.createFriendRequestPairKey(firstUserId, secondUserId));

    return (row as { id: string; requesterUserId: string; targetUserId: string } | undefined) ?? null;
  }

  public createFriendRequest(input: {
    id: string;
    requesterUserId: string;
    targetUserId: string;
    createdAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO friend_requests (id, requester_user_id, target_user_id, pair_key, status, created_at, responded_at)
         VALUES (?, ?, ?, ?, 'pending', ?, NULL)`
      )
      .run(
        input.id,
        input.requesterUserId,
        input.targetUserId,
        this.createFriendRequestPairKey(input.requesterUserId, input.targetUserId),
        input.createdAt
      );
  }

  public listIncomingFriendRequests(userId: string): FriendRequestView[] {
    return this.db
      .prepare(
        `SELECT
           fr.id AS id,
           fr.created_at AS createdAt,
           u.id AS userId,
           u.public_id AS publicId,
           u.nickname AS nickname,
           u.last_seen_at AS lastSeenAt
         FROM friend_requests fr
         JOIN users u ON u.id = fr.requester_user_id
         WHERE fr.target_user_id = ? AND fr.status = 'pending'
         ORDER BY fr.created_at DESC`
      )
      .all(userId)
      .map((row) => {
        const typed = row as {
          id: string;
          createdAt: string;
          userId: string;
          publicId: string;
          nickname: string;
          lastSeenAt: string;
        };

        return {
          id: typed.id,
          createdAt: typed.createdAt,
          user: {
            id: typed.userId,
            publicId: typed.publicId,
            nickname: typed.nickname,
            about: "",
            lastSeenAt: typed.lastSeenAt
          }
        };
      });
  }

  public listOutgoingFriendRequests(userId: string): FriendRequestView[] {
    return this.db
      .prepare(
        `SELECT
           fr.id AS id,
           fr.created_at AS createdAt,
           u.id AS userId,
           u.public_id AS publicId,
           u.nickname AS nickname,
           u.last_seen_at AS lastSeenAt
         FROM friend_requests fr
         JOIN users u ON u.id = fr.target_user_id
         WHERE fr.requester_user_id = ? AND fr.status = 'pending'
         ORDER BY fr.created_at DESC`
      )
      .all(userId)
      .map((row) => {
        const typed = row as {
          id: string;
          createdAt: string;
          userId: string;
          publicId: string;
          nickname: string;
          lastSeenAt: string;
        };

        return {
          id: typed.id,
          createdAt: typed.createdAt,
          user: {
            id: typed.userId,
            publicId: typed.publicId,
            nickname: typed.nickname,
            about: "",
            lastSeenAt: typed.lastSeenAt
          }
        };
      });
  }

  public acceptFriendRequest(requestId: string, targetUserId: string, respondedAt: string): boolean {
    const request = this.db
      .prepare(
        `SELECT requester_user_id AS requesterUserId, target_user_id AS targetUserId
         FROM friend_requests
         WHERE id = ? AND status = 'pending'`
      )
      .get(requestId) as { requesterUserId: string; targetUserId: string } | undefined;

    if (!request || request.targetUserId !== targetUserId) {
      return false;
    }

    const accept = this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE friend_requests
           SET status = 'accepted', responded_at = ?
           WHERE id = ?`
        )
        .run(respondedAt, requestId);

      this.addContactPair({
        userId: request.requesterUserId,
        contactUserId: request.targetUserId,
        createdAt: respondedAt
      });
    });

    accept();
    return true;
  }

  public declineFriendRequest(requestId: string, targetUserId: string, respondedAt: string): boolean {
    const result = this.db
      .prepare(
        `UPDATE friend_requests
         SET status = 'declined', responded_at = ?
         WHERE id = ? AND target_user_id = ? AND status = 'pending'`
      )
      .run(respondedAt, requestId, targetUserId);

    return result.changes > 0;
  }

  public touchUser(userId: string, lastSeenAt: string): void {
    this.db
      .prepare(`UPDATE users SET last_seen_at = ? WHERE id = ?`)
      .run(lastSeenAt, userId);
  }

  public createSession(input: {
    id: string;
    userId: string;
    tokenHash: string;
    expiresAt: string;
    createdAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(input.id, input.userId, input.tokenHash, input.expiresAt, input.createdAt);
  }

  public getSessionByTokenHash(tokenHash: string, nowIso: string): SessionContext | null {
    const row = this.db
      .prepare(
        `SELECT
           s.id AS sessionId,
           u.id AS userId,
           u.public_id AS publicId,
           u.nickname AS nickname,
           u.about_text AS about,
           u.last_seen_at AS lastSeenAt,
           sp.id AS spaceId,
           sp.name AS spaceName,
           sp.message_ttl_hours AS messageTtlHours
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         JOIN spaces sp ON sp.id = u.space_id
         WHERE s.token_hash = ? AND s.expires_at > ?`
      )
      .get(tokenHash, nowIso) as
      | {
          sessionId: string;
          userId: string;
          publicId: string;
          nickname: string;
          about: string;
          lastSeenAt: string;
          spaceId: number;
          spaceName: string;
          messageTtlHours: number;
        }
      | undefined;

    if (!row) {
      return null;
    }

    return {
      sessionId: row.sessionId,
      user: {
        id: row.userId,
        publicId: row.publicId,
        nickname: row.nickname,
        about: row.about,
        lastSeenAt: row.lastSeenAt
      },
      space: {
        id: row.spaceId,
        name: row.spaceName,
        messageTtlHours: row.messageTtlHours
      }
    };
  }

  public deleteSessionByTokenHash(tokenHash: string): void {
    this.db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
  }

  public registerPushToken(input: {
    userId: string;
    token: string;
    platform: MobilePlatform;
    deviceName?: string | null;
    appVersion?: string | null;
    registeredAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO push_registrations (user_id, token, platform, device_name, app_version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(token) DO UPDATE SET
           user_id = excluded.user_id,
           platform = excluded.platform,
           device_name = excluded.device_name,
           app_version = excluded.app_version,
           updated_at = excluded.updated_at`
      )
      .run(
        input.userId,
        input.token,
        input.platform,
        input.deviceName ?? null,
        input.appVersion ?? null,
        input.registeredAt,
        input.registeredAt
      );
  }

  public unregisterPushToken(userId: string, token: string): boolean {
    const result = this.db
      .prepare(
        `DELETE FROM push_registrations
         WHERE user_id = ? AND token = ?`
      )
      .run(userId, token);

    return result.changes > 0;
  }

  public listPushRegistrations(userId: string): PushRegistrationStatus[] {
    return this.db
      .prepare(
        `SELECT platform, token, created_at AS registeredAt, app_version AS appVersion, device_name AS deviceName
         FROM push_registrations
         WHERE user_id = ?
         ORDER BY updated_at DESC`
      )
      .all(userId)
      .map((row) => {
        const typed = row as {
          platform: MobilePlatform;
          token: string;
          registeredAt: string;
          appVersion: string | null;
          deviceName: string | null;
        };

        return {
          platform: typed.platform,
          tokenPreview:
            typed.token.length > 12 ? `${typed.token.slice(0, 6)}...${typed.token.slice(-4)}` : typed.token,
          registeredAt: typed.registeredAt,
          appVersion: typed.appVersion,
          deviceName: typed.deviceName
        };
      });
  }

  public listRoomIdsForUser(userId: string): string[] {
    const rows = this.db
      .prepare(`SELECT room_id AS roomId FROM room_members WHERE user_id = ?`)
      .all(userId) as Array<{ roomId: string }>;

    return rows.map((row) => row.roomId);
  }

  public canAccessRoom(roomId: string, userId: string): boolean {
    const row = this.db
      .prepare(
        `SELECT 1
         FROM room_members
         WHERE room_id = ? AND user_id = ?`
      )
      .get(roomId, userId);

    return Boolean(row);
  }

  public listRoomsForUser(userId: string, nowIso: string): RoomSummary[] {
    const rooms = this.db
      .prepare(
        `SELECT
           r.id,
           r.title,
           r.is_general AS isGeneral,
           r.is_direct AS isDirect,
           r.join_key AS joinKey,
           r.created_at AS createdAt
         FROM rooms r
         JOIN room_members rm ON rm.room_id = r.id
         WHERE rm.user_id = ?
         ORDER BY
           CASE
             WHEN r.is_general = 1 THEN 0
             WHEN r.is_direct = 1 THEN 1
             ELSE 2
           END ASC,
           COALESCE((
             SELECT MAX(m.created_at)
             FROM messages m
             WHERE m.room_id = r.id AND m.expires_at > ?
           ), r.created_at) DESC`
      )
      .all(userId, nowIso) as Array<{
      id: string;
      title: string;
      isGeneral: number;
      isDirect: number;
      joinKey: string | null;
      createdAt: string;
    }>;

    return rooms.map((room) => {
      const members = this.listRoomMembers(room.id);
      const lastMessage = this.getLastMessageForRoom(room.id, nowIso);
      const currentMember = members.find((member) => member.userId === userId) ?? null;
      const canManageMembers = room.isDirect !== 1 && currentMember?.role === "admin";
      const canSendMessages = room.isDirect === 1 || currentMember?.role === "admin" || currentMember?.role === "basic";
      const canInviteMembers = room.isDirect !== 1 && (currentMember?.role === "admin" || currentMember?.role === "basic");

      return {
        id: room.id,
        title: room.title,
        isGeneral: room.isGeneral === 1,
        isDirect: room.isDirect === 1,
        createdAt: room.createdAt,
        joinKey: room.joinKey,
        currentUserRole: currentMember?.role ?? null,
        canManageMembers,
        canSendMessages,
        canInviteMembers,
        members,
        memberIds: members.map((member) => member.userId),
        memberNames: members.map((member) => member.nickname),
        lastMessage
      };
    });
  }

  public createRoom(input: {
    id: string;
    spaceId: number;
    title: string;
    createdBy: string;
    createdAt: string;
  }): RoomSummary {
    const joinKey = this.generateRoomJoinKey();
    const insert = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO rooms (id, space_id, title, created_by, is_general, is_direct, direct_pair_key, join_key, created_at)
           VALUES (?, ?, ?, ?, 0, 0, NULL, ?, ?)`
        )
        .run(input.id, input.spaceId, input.title, input.createdBy, joinKey, input.createdAt);

      this.db
        .prepare(
          `INSERT INTO room_members (room_id, user_id, role, joined_at)
           VALUES (?, ?, 'admin', ?)`
        )
        .run(input.id, input.createdBy, input.createdAt);
    });

    insert();
    return this.listRoomsForUser(input.createdBy, input.createdAt).find((room) => room.id === input.id)!;
  }

  public joinRoomByKey(input: {
    spaceId: number;
    userId: string;
    joinKey: string;
    joinedAt: string;
  }): RoomSummary | null {
    const room = this.db
      .prepare(
        `SELECT id
         FROM rooms
         WHERE space_id = ? AND is_direct = 0 AND upper(join_key) = upper(?)`
      )
      .get(input.spaceId, input.joinKey) as { id: string } | undefined;

    if (!room) {
      return null;
    }

    this.db
      .prepare(
        `INSERT OR IGNORE INTO room_members (room_id, user_id, role, joined_at)
         VALUES (?, ?, 'basic', ?)`
      )
      .run(room.id, input.userId, input.joinedAt);

    return this.listRoomsForUser(input.userId, input.joinedAt).find((entry) => entry.id === room.id) ?? null;
  }

  public findUserByIdInSpace(spaceId: number, userId: string): UserView | null {
    const row = this.db
      .prepare(
        `SELECT id, public_id AS publicId, nickname, about_text AS about, last_seen_at AS lastSeenAt
         FROM users
         WHERE space_id = ? AND id = ?`
      )
      .get(spaceId, userId);

    return (row as UserView | undefined) ?? null;
  }

  public findDirectRoomPeer(roomId: string, userId: string): UserView | null {
    const row = this.db
      .prepare(
        `SELECT u.id, u.public_id AS publicId, u.nickname, u.about_text AS about, u.last_seen_at AS lastSeenAt
         FROM rooms r
         JOIN room_members self_member ON self_member.room_id = r.id
         JOIN room_members peer_member ON peer_member.room_id = r.id AND peer_member.user_id <> self_member.user_id
         JOIN users u ON u.id = peer_member.user_id
         WHERE r.id = ? AND r.is_direct = 1 AND self_member.user_id = ?`
      )
      .get(roomId, userId);

    return (row as UserView | undefined) ?? null;
  }

  public createOrGetDirectRoom(input: {
    id: string;
    spaceId: number;
    createdBy: string;
    otherUserId: string;
    createdAt: string;
  }): RoomSummary {
    const pairKey = this.createDirectPairKey(input.createdBy, input.otherUserId);

    const existing = this.db
      .prepare(
        `SELECT id
         FROM rooms
         WHERE space_id = ? AND direct_pair_key = ?`
      )
      .get(input.spaceId, pairKey) as { id: string } | undefined;

    if (existing) {
      return this.listRoomsForUser(input.createdBy, input.createdAt).find((room) => room.id === existing.id)!;
    }

    const members = [input.createdBy, input.otherUserId];
    const otherUser = this.findUserByIdInSpace(input.spaceId, input.otherUserId);
    const roomTitle = otherUser ? `Личный чат: ${otherUser.nickname}` : "Личный чат";

    const insert = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO rooms (id, space_id, title, created_by, is_general, is_direct, direct_pair_key, join_key, created_at)
           VALUES (?, ?, ?, ?, 0, 1, ?, NULL, ?)`
        )
        .run(input.id, input.spaceId, roomTitle, input.createdBy, pairKey, input.createdAt);

      const addMember = this.db.prepare(
        `INSERT INTO room_members (room_id, user_id, role, joined_at)
         VALUES (?, ?, 'basic', ?)`
      );

      for (const memberId of members) {
        addMember.run(input.id, memberId, input.createdAt);
      }
    });

    insert();
    return this.listRoomsForUser(input.createdBy, input.createdAt).find((room) => room.id === input.id)!;
  }

  public allMembersBelongToSpace(spaceId: number, memberIds: string[]): boolean {
    if (memberIds.length === 0) {
      return false;
    }

    const placeholders = memberIds.map(() => "?").join(", ");
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM users
         WHERE space_id = ? AND id IN (${placeholders})`
      )
      .get(spaceId, ...memberIds) as { count: number };

    return row.count === memberIds.length;
  }

  public listMessagesForRoom(roomId: string, nowIso: string): MessageView[] {
    const rows = this.db
      .prepare(
        `SELECT
           m.id,
           m.room_id,
           m.author_id,
           u.nickname AS author_nickname,
           m.text,
           m.created_at,
           m.expires_at,
           a.id AS attachment_id,
           a.mime_type,
           a.size_bytes,
           a.original_name
         FROM messages m
         JOIN users u ON u.id = m.author_id
         LEFT JOIN attachments a ON a.message_id = m.id
         WHERE m.room_id = ? AND m.expires_at > ?
         ORDER BY m.created_at ASC`
      )
      .all(roomId, nowIso) as MessageRow[];

    return rows.map((row) => this.mapMessageRow(row));
  }

  public createMessage(input: {
    id: string;
    roomId: string;
    authorId: string;
    authorNickname: string;
    text: string;
    createdAt: string;
    expiresAt: string;
    attachment: AttachmentInsert | null;
  }): MessageView {
    const insert = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO messages (id, room_id, author_id, text, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(input.id, input.roomId, input.authorId, input.text, input.expiresAt, input.createdAt);

      if (input.attachment) {
        this.db
          .prepare(
            `INSERT INTO attachments (id, message_id, storage_path, mime_type, size_bytes, original_name)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(
            input.attachment.id,
            input.id,
            input.attachment.storagePath,
            input.attachment.mimeType,
            input.attachment.sizeBytes,
            input.attachment.originalName
          );
      }
    });

    insert();
    return this.getMessageById(input.id)!;
  }

  public getMessageById(messageId: string): MessageView | null {
    const row = this.db
      .prepare(
        `SELECT
           m.id,
           m.room_id,
           m.author_id,
           u.nickname AS author_nickname,
           m.text,
           m.created_at,
           m.expires_at,
           a.id AS attachment_id,
           a.mime_type,
           a.size_bytes,
           a.original_name
         FROM messages m
         JOIN users u ON u.id = m.author_id
         LEFT JOIN attachments a ON a.message_id = m.id
         WHERE m.id = ?`
      )
      .get(messageId) as MessageRow | undefined;

    return row ? this.mapMessageRow(row) : null;
  }

  public getAttachmentForUser(attachmentId: string, userId: string, nowIso: string):
    | { storagePath: string; mimeType: string; originalName: string }
    | null {
    const row = this.db
      .prepare(
        `SELECT a.storage_path AS storagePath, a.mime_type AS mimeType, a.original_name AS originalName
         FROM attachments a
         JOIN messages m ON m.id = a.message_id
         JOIN room_members rm ON rm.room_id = m.room_id
         WHERE a.id = ? AND rm.user_id = ? AND m.expires_at > ?`
      )
      .get(attachmentId, userId, nowIso);

    return (row as { storagePath: string; mimeType: string; originalName: string } | undefined) ?? null;
  }

  public cleanupExpiredMessages(nowIso: string): CleanupResult[] {
    const rows = this.db
      .prepare(
        `SELECT
           m.id AS messageId,
           m.room_id AS roomId,
           a.storage_path AS storagePath
         FROM messages m
         LEFT JOIN attachments a ON a.message_id = m.id
         WHERE m.expires_at <= ?`
      )
      .all(nowIso) as CleanupResult[];

    this.db.prepare(`DELETE FROM messages WHERE expires_at <= ?`).run(nowIso);
    return rows;
  }

  private getLastMessageForRoom(roomId: string, nowIso: string): MessageView | null {
    const row = this.db
      .prepare(
        `SELECT
           m.id,
           m.room_id,
           m.author_id,
           u.nickname AS author_nickname,
           m.text,
           m.created_at,
           m.expires_at,
           a.id AS attachment_id,
           a.mime_type,
           a.size_bytes,
           a.original_name
         FROM messages m
         JOIN users u ON u.id = m.author_id
         LEFT JOIN attachments a ON a.message_id = m.id
         WHERE m.room_id = ? AND m.expires_at > ?
         ORDER BY m.created_at DESC
         LIMIT 1`
      )
      .get(roomId, nowIso) as MessageRow | undefined;

    return row ? this.mapMessageRow(row) : null;
  }

  private mapMessageRow(row: MessageRow): MessageView {
    const attachment: AttachmentView | null = row.attachment_id
      ? {
          id: row.attachment_id,
          url: `/api/attachments/${row.attachment_id}`,
          mimeType: row.mime_type ?? "application/octet-stream",
          sizeBytes: row.size_bytes ?? 0,
          originalName: row.original_name ?? "image"
        }
      : null;

    return {
      id: row.id,
      roomId: row.room_id,
      authorId: row.author_id,
      authorNickname: row.author_nickname,
      text: row.text,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      attachment
    };
  }

  public updateUserProfile(input: {
    userId: string;
    nickname: string;
    about: string;
    updatedAt: string;
  }): UserView {
    this.db
      .prepare(
        `UPDATE users
         SET nickname = ?, about_text = ?, last_seen_at = ?
         WHERE id = ?`
      )
      .run(input.nickname, input.about, input.updatedAt, input.userId);

    return (this.db
      .prepare(
        `SELECT id, public_id AS publicId, nickname, about_text AS about, last_seen_at AS lastSeenAt
         FROM users
         WHERE id = ?`
      )
      .get(input.userId) ?? null) as UserView;
  }

  public getRoomMemberRole(roomId: string, userId: string): RoomMemberRole | null {
    const row = this.db
      .prepare(
        `SELECT role
         FROM room_members
         WHERE room_id = ? AND user_id = ?`
      )
      .get(roomId, userId) as { role: RoomMemberRole } | undefined;

    return row?.role ?? null;
  }

  public canUserSendMessage(roomId: string, userId: string): boolean {
    const room = this.db
      .prepare(`SELECT is_direct AS isDirect FROM rooms WHERE id = ?`)
      .get(roomId) as { isDirect: number } | undefined;

    if (!room) {
      return false;
    }

    if (room.isDirect === 1) {
      return this.canAccessRoom(roomId, userId);
    }

    const role = this.getRoomMemberRole(roomId, userId);
    return role === "admin" || role === "basic";
  }

  public canUserInviteMembers(roomId: string, userId: string): boolean {
    const room = this.db
      .prepare(`SELECT is_direct AS isDirect FROM rooms WHERE id = ?`)
      .get(roomId) as { isDirect: number } | undefined;

    if (!room || room.isDirect === 1) {
      return false;
    }

    const role = this.getRoomMemberRole(roomId, userId);
    return role === "admin" || role === "basic";
  }

  public updateRoomMemberRole(input: {
    roomId: string;
    actorUserId: string;
    targetUserId: string;
    role: RoomMemberRole;
    nowIso: string;
  }): boolean {
    const room = this.db
      .prepare(`SELECT is_direct AS isDirect FROM rooms WHERE id = ?`)
      .get(input.roomId) as { isDirect: number } | undefined;

    if (!room || room.isDirect === 1 || input.actorUserId === input.targetUserId) {
      return false;
    }

    const actorRole = this.getRoomMemberRole(input.roomId, input.actorUserId);
    if (actorRole !== "admin") {
      return false;
    }

    const targetRole = this.getRoomMemberRole(input.roomId, input.targetUserId);
    if (!targetRole) {
      return false;
    }

    if (targetRole === "admin" && input.role !== "admin") {
      const adminCount = this.db
        .prepare(
          `SELECT COUNT(*) AS count
           FROM room_members
           WHERE room_id = ? AND role = 'admin'`
        )
        .get(input.roomId) as { count: number };

      if (adminCount.count <= 1) {
        return false;
      }
    }

    this.db
      .prepare(
        `UPDATE room_members
         SET role = ?
         WHERE room_id = ? AND user_id = ?`
      )
      .run(input.role, input.roomId, input.targetUserId);

    return true;
  }

  public removeRoomMember(input: {
    roomId: string;
    actorUserId: string;
    targetUserId: string;
  }): boolean {
    const room = this.db
      .prepare(`SELECT is_direct AS isDirect FROM rooms WHERE id = ?`)
      .get(input.roomId) as { isDirect: number } | undefined;

    if (!room || room.isDirect === 1 || input.actorUserId === input.targetUserId) {
      return false;
    }

    const actorRole = this.getRoomMemberRole(input.roomId, input.actorUserId);
    if (actorRole !== "admin") {
      return false;
    }

    const targetRole = this.getRoomMemberRole(input.roomId, input.targetUserId);
    if (!targetRole) {
      return false;
    }

    if (targetRole === "admin") {
      const adminCount = this.db
        .prepare(
          `SELECT COUNT(*) AS count
           FROM room_members
           WHERE room_id = ? AND role = 'admin'`
        )
        .get(input.roomId) as { count: number };

      if (adminCount.count <= 1) {
        return false;
      }
    }

    const result = this.db
      .prepare(
        `DELETE FROM room_members
         WHERE room_id = ? AND user_id = ?`
      )
      .run(input.roomId, input.targetUserId);

    return result.changes > 0;
  }

  private listRoomMembers(roomId: string): RoomMemberView[] {
    return this.db
      .prepare(
        `SELECT
           u.id AS userId,
           u.public_id AS publicId,
           u.nickname AS nickname,
           rm.role AS role,
           rm.joined_at AS joinedAt
         FROM room_members rm
         JOIN users u ON u.id = rm.user_id
         WHERE rm.room_id = ?
         ORDER BY
           CASE rm.role
             WHEN 'admin' THEN 0
             WHEN 'basic' THEN 1
             ELSE 2
           END ASC,
           lower(u.nickname) ASC`
      )
      .all(roomId) as RoomMemberView[];
  }
}
