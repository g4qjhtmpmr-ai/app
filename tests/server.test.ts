import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { io as createSocketClient } from "socket.io-client";

import { createMessengerApp } from "../src/server/app";
import type {
  AuthResponse,
  CallAnswerPayload,
  CallBusyPayload,
  CallConfigResponse,
  IncomingCallPayload,
  MessageView,
  PushStatusResponse,
  RoomSummary,
  SocketMessageReceivedPayload
} from "../src/shared";

interface TestClient {
  cookie: string;
  request: (path: string, init?: RequestInit) => Promise<Response>;
  json: <T>(path: string, init?: RequestInit) => Promise<T>;
}

function createClient(baseUrl: string): TestClient {
  let cookie = "";

  return {
    get cookie() {
      return cookie;
    },
    async request(path, init) {
      const headers = new Headers(init?.headers);
      if (cookie) {
        headers.set("cookie", cookie);
      }

      const response = await fetch(`${baseUrl}${path}`, {
        ...init,
        headers
      });

      const setCookie = response.headers.get("set-cookie");
      if (setCookie) {
        cookie = setCookie.split(";")[0] ?? cookie;
      }

      return response;
    },
    async json(path, init) {
      const response = await this.request(path, init);
      const data = (await response.json()) as unknown;
      if (!response.ok) {
        throw new Error(JSON.stringify(data));
      }
      return data as never;
    }
  };
}

async function createHarness() {
  const root = join(tmpdir(), `family-chat-${Date.now()}-${Math.random().toString(16).slice(2)}`);
  await mkdir(root, { recursive: true });

  let currentTime = new Date("2026-06-15T10:00:00.000Z");
  const { app, cleanupExpiredData } = await createMessengerApp({
    dbPath: join(root, "messenger.sqlite"),
    uploadsDir: join(root, "uploads"),
    cleanupIntervalMs: 60_000,
    now: () => currentTime
  });

  const address = await app.listen({ port: 0, host: "127.0.0.1" });
  const baseUrl = typeof address === "string" ? address : `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    cleanupExpiredData,
    setTime(nextTime: Date) {
      currentTime = nextTime;
    },
    async close() {
      await app.close();
      await rm(root, { recursive: true, force: true });
    }
  };
}

async function bootstrap(baseUrl: string) {
  const response = await fetch(`${baseUrl}/api/bootstrap`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      name: "Семейный круг",
      messageTtlHours: 1
    })
  });

  expect(response.status).toBe(201);
}

async function register(client: TestClient, nickname: string) {
  const response = await client.request("/api/auth/register", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      nickname,
      password: "strong-password"
    })
  });

  const data = await response.json();
  return { response, data };
}

async function connectSocket(baseUrl: string, cookie: string) {
  const socket = createSocketClient(baseUrl, {
    transports: ["websocket"],
    extraHeaders: {
      Cookie: cookie
    }
  });

  await new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("connect_error", reject);
  });

  return socket;
}

async function withEnv<T>(
  env: Partial<
    Record<
      "RTC_STUN_URLS" | "RTC_TURN_URLS" | "RTC_TURN_USERNAME" | "RTC_TURN_CREDENTIAL" | "RTC_REQUIRE_TLS" | "CALL_TECHNICAL_LOGS",
      string | undefined
    >
  >,
  run: () => Promise<T>
) {
  const previous = {
    RTC_STUN_URLS: process.env.RTC_STUN_URLS,
    RTC_TURN_URLS: process.env.RTC_TURN_URLS,
    RTC_TURN_USERNAME: process.env.RTC_TURN_USERNAME,
    RTC_TURN_CREDENTIAL: process.env.RTC_TURN_CREDENTIAL,
    RTC_REQUIRE_TLS: process.env.RTC_REQUIRE_TLS,
    CALL_TECHNICAL_LOGS: process.env.CALL_TECHNICAL_LOGS
  };

  Object.assign(process.env, env);

  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

describe("family messenger server", () => {
  test("registers users and rejects duplicate nicknames", async () => {
    const harness = await createHarness();
    await bootstrap(harness.baseUrl);
    const alice = createClient(harness.baseUrl);

    const created = await register(alice, "Alice");
    expect(created.response.status).toBe(201);
    expect((created.data as AuthResponse).user.nickname).toBe("Alice");
    expect((created.data as AuthResponse).user.publicId).toMatch(/^FAM-[A-F0-9]{8}$/);

    const duplicate = await register(createClient(harness.baseUrl), "Alice");
    expect(duplicate.response.status).toBe(409);

    await harness.close();
  });

  test("creates rooms with join keys and blocks access for non-members", async () => {
    const harness = await createHarness();
    await bootstrap(harness.baseUrl);

    const alice = createClient(harness.baseUrl);
    const bob = createClient(harness.baseUrl);
    const carol = createClient(harness.baseUrl);

    const aliceAuth = (await register(alice, "Alice")).data as AuthResponse;
    const bobAuth = (await register(bob, "Bob")).data as AuthResponse;
    await register(carol, "Carol");

    const roomResponse = await alice.request("/api/rooms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        title: "Родители"
      })
    });

    expect(roomResponse.status).toBe(201);
    const room = (await roomResponse.json()) as RoomSummary;
    expect(room.joinKey).toMatch(/^ROOM-[A-F0-9]{8}$/);
    expect(room.memberIds).toContain(aliceAuth.user.id);
    expect(room.memberIds).not.toContain(bobAuth.user.id);
    expect(room.isDirect).toBe(false);
    expect(room.currentUserRole).toBe("admin");
    expect(room.canManageMembers).toBe(true);

    const joinResponse = await bob.request("/api/rooms/join", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        joinKey: room.joinKey
      })
    });
    expect(joinResponse.status).toBe(201);
    const joinedRoom = (await joinResponse.json()) as RoomSummary;
    expect(joinedRoom.id).toBe(room.id);
    expect(joinedRoom.memberIds).toContain(bobAuth.user.id);
    expect(joinedRoom.currentUserRole).toBe("basic");
    expect(joinedRoom.canSendMessages).toBe(true);

    const roleUpdateResponse = await alice.request(`/api/rooms/${room.id}/members/${bobAuth.user.id}/role`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        role: "reader"
      })
    });
    expect(roleUpdateResponse.status).toBe(200);

    const blockedMessageResponse = await bob.request(`/api/rooms/${room.id}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        text: "Я только читаю"
      })
    });
    expect(blockedMessageResponse.status).toBe(403);

    const denied = await carol.request(`/api/rooms/${room.id}/messages`);
    expect(denied.status).toBe(403);

    await harness.close();
  });

  test("creates friend requests by public id, accepts them, and reuses one direct chat per pair", async () => {
    const harness = await createHarness();
    await bootstrap(harness.baseUrl);

    const alice = createClient(harness.baseUrl);
    const bob = createClient(harness.baseUrl);

    const aliceAuth = (await register(alice, "Alice")).data as AuthResponse;
    const bobAuth = (await register(bob, "Bob")).data as AuthResponse;

    const forbidden = await alice.request("/api/direct-rooms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        userId: bobAuth.user.id
      })
    });
    expect(forbidden.status).toBe(403);

    const lookupResponse = await alice.request(`/api/users/by-public-id/${encodeURIComponent(bobAuth.user.publicId)}`);
    expect(lookupResponse.status).toBe(200);
    const lookupPayload = (await lookupResponse.json()) as {
      user: { id: string; publicId: string; nickname: string } | null;
      isContact: boolean;
      hasIncomingRequest: boolean;
      hasOutgoingRequest: boolean;
    };
    expect(lookupPayload.user?.id).toBe(bobAuth.user.id);
    expect(lookupPayload.isContact).toBe(false);

    const friendRequestResponse = await alice.request("/api/friend-requests", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        publicId: bobAuth.user.publicId
      })
    });
    expect(friendRequestResponse.status).toBe(201);
    const outgoingAuth = (await friendRequestResponse.json()) as AuthResponse;
    expect(outgoingAuth.outgoingFriendRequests).toHaveLength(1);
    expect(outgoingAuth.outgoingFriendRequests[0]?.user.id).toBe(bobAuth.user.id);

    const bobMe = await bob.request("/api/me");
    expect(bobMe.status).toBe(200);
    const bobPayload = (await bobMe.json()) as AuthResponse;
    expect(bobPayload.incomingFriendRequests).toHaveLength(1);
    expect(bobPayload.incomingFriendRequests[0]?.user.id).toBe(aliceAuth.user.id);

    const acceptResponse = await bob.request(
      `/api/friend-requests/${bobPayload.incomingFriendRequests[0]!.id}/accept`,
      {
        method: "POST"
      }
    );
    expect(acceptResponse.status).toBe(200);
    const acceptedAuth = (await acceptResponse.json()) as AuthResponse;
    expect(acceptedAuth.contactIds).toContain(aliceAuth.user.id);
    expect(acceptedAuth.incomingFriendRequests).toHaveLength(0);

    const aliceMe = await alice.request("/api/me");
    expect(aliceMe.status).toBe(200);
    const alicePayload = (await aliceMe.json()) as AuthResponse;
    expect(alicePayload.contactIds).toContain(bobAuth.user.id);
    expect(alicePayload.outgoingFriendRequests).toHaveLength(0);

    const first = await alice.request("/api/direct-rooms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        userId: bobAuth.user.id
      })
    });
    expect(first.status).toBe(201);
    const firstRoom = (await first.json()) as RoomSummary;
    expect(firstRoom.isDirect).toBe(true);
    expect(firstRoom.memberIds).toHaveLength(2);

    const second = await alice.request("/api/direct-rooms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        userId: bobAuth.user.id
      })
    });
    expect(second.status).toBe(201);
    const secondRoom = (await second.json()) as RoomSummary;
    expect(secondRoom.id).toBe(firstRoom.id);

    await harness.close();
  });

  test("delivers realtime messages to room members", async () => {
    const harness = await createHarness();
    await bootstrap(harness.baseUrl);

    const alice = createClient(harness.baseUrl);
    const bob = createClient(harness.baseUrl);
    const aliceAuth = (await register(alice, "Alice")).data as AuthResponse;
    const bobAuth = (await register(bob, "Bob")).data as AuthResponse;

    const room = (await alice.json<RoomSummary>("/api/rooms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        title: "Тест realtime"
      })
    })) as RoomSummary;

    const joinResponse = await bob.request("/api/rooms/join", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        joinKey: room.joinKey
      })
    });
    expect(joinResponse.status).toBe(201);

    const bobSocket = createSocketClient(harness.baseUrl, {
      transports: ["websocket"],
      extraHeaders: {
        Cookie: bob.cookie
      }
    });

    await new Promise<void>((resolve, reject) => {
      bobSocket.once("connect", resolve);
      bobSocket.once("connect_error", reject);
    });

    bobSocket.emit("room:join", room.id);

    const messagePromise = new Promise<SocketMessageReceivedPayload>((resolve) => {
      bobSocket.once("message:receive", resolve);
    });

    const sendResponse = await alice.request(`/api/rooms/${room.id}/messages`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        text: "Привет семье"
      })
    });

    expect(sendResponse.status).toBe(201);
    const payload = await messagePromise;
    expect(payload.roomId).toBe(room.id);
    expect(payload.message.text).toBe("Привет семье");
    expect(payload.message.authorId).toBe(aliceAuth.user.id);

    bobSocket.disconnect();
    await harness.close();
  });

  test("allows call signaling only between contacts in one direct chat and reports busy state", async () => {
    const harness = await createHarness();
    await bootstrap(harness.baseUrl);

    const alice = createClient(harness.baseUrl);
    const bob = createClient(harness.baseUrl);
    const carol = createClient(harness.baseUrl);

    const aliceAuth = (await register(alice, "Alice")).data as AuthResponse;
    const bobAuth = (await register(bob, "Bob")).data as AuthResponse;
    const carolAuth = (await register(carol, "Carol")).data as AuthResponse;

    await alice.request("/api/friend-requests", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        publicId: bobAuth.user.publicId
      })
    });

    const bobMe = (await bob.json<AuthResponse>("/api/me")) as AuthResponse;
    await bob.request(`/api/friend-requests/${bobMe.incomingFriendRequests[0]!.id}/accept`, {
      method: "POST"
    });

    await carol.request("/api/friend-requests", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        publicId: aliceAuth.user.publicId
      })
    });

    const aliceAfterCarol = (await alice.json<AuthResponse>("/api/me")) as AuthResponse;
    await alice.request(`/api/friend-requests/${aliceAfterCarol.incomingFriendRequests[0]!.id}/accept`, {
      method: "POST"
    });

    const directRoom = (await alice.json<RoomSummary>("/api/direct-rooms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        userId: bobAuth.user.id
      })
    })) as RoomSummary;

    const unrelatedGroup = (await alice.json<RoomSummary>("/api/rooms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        title: "Случайная комната"
      })
    })) as RoomSummary;

    const aliceSocket = await connectSocket(harness.baseUrl, alice.cookie);
    const bobSocket = await connectSocket(harness.baseUrl, bob.cookie);
    const carolSocket = await connectSocket(harness.baseUrl, carol.cookie);

    const incomingCallPromise = new Promise<IncomingCallPayload>((resolve) => {
      bobSocket.once("call:offer", resolve);
    });

    const offerAck = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      aliceSocket.emit(
        "call:offer",
        {
          callId: "call-alice-bob",
          roomId: directRoom.id,
          calleeUserId: bobAuth.user.id,
          offer: {
            type: "offer",
            sdp: "fake-offer"
          }
        },
        resolve
      );
    });

    expect(offerAck.ok).toBe(true);
    const incomingCall = await incomingCallPromise;
    expect(incomingCall.callId).toBe("call-alice-bob");
    expect(incomingCall.caller.id).toBe(aliceAuth.user.id);

    const answerPromise = new Promise<CallAnswerPayload>((resolve) => {
      aliceSocket.once("call:answer", resolve);
    });

    const answerAck = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      bobSocket.emit(
        "call:answer",
        {
          callId: "call-alice-bob",
          roomId: directRoom.id,
          answer: {
            type: "answer",
            sdp: "fake-answer"
          }
        },
        resolve
      );
    });

    expect(answerAck.ok).toBe(true);
    const answerPayload = await answerPromise;
    expect(answerPayload.answer.sdp).toBe("fake-answer");

    const duplicateAnswerAck = await new Promise<{ ok: boolean; error?: string; code?: string }>((resolve) => {
      bobSocket.emit(
        "call:answer",
        {
          callId: "call-alice-bob",
          roomId: directRoom.id,
          answer: {
            type: "answer",
            sdp: "duplicate-answer"
          }
        },
        resolve
      );
    });

    expect(duplicateAnswerAck.ok).toBe(false);
    expect(duplicateAnswerAck.code).toBe("invalid");

    const busyPromise = new Promise<CallBusyPayload>((resolve) => {
      carolSocket.once("call:busy", resolve);
    });

    const busyAck = await new Promise<{ ok: boolean; error?: string; code?: string }>((resolve) => {
      carolSocket.emit(
        "call:offer",
        {
          callId: "call-carol-alice",
          roomId: unrelatedGroup.id,
          calleeUserId: aliceAuth.user.id,
          offer: {
            type: "offer",
            sdp: "another-offer"
          }
        },
        resolve
      );
    });

    expect(busyAck.ok).toBe(false);
    expect(busyAck.code).toBe("busy");
    const busyPayload = await busyPromise;
    expect(busyPayload.reason).toBe("busy");

    const hangupAck = await new Promise<{ ok: boolean; error?: string; code?: string }>((resolve) => {
      bobSocket.emit(
        "call:hangup",
        {
          callId: "call-alice-bob",
          roomId: directRoom.id
        },
        resolve
      );
    });

    expect(hangupAck.ok).toBe(true);

    const staleIceAck = await new Promise<{ ok: boolean; error?: string; code?: string }>((resolve) => {
      aliceSocket.emit(
        "call:ice-candidate",
        {
          callId: "call-alice-bob",
          roomId: directRoom.id,
          candidate: {
            candidate: "candidate:1 1 udp 2122260223 127.0.0.1 9999 typ host",
            sdpMid: "0",
            sdpMLineIndex: 0,
            usernameFragment: null
          }
        },
        resolve
      );
    });

    expect(staleIceAck.ok).toBe(false);
    expect(staleIceAck.code).toBe("not-found");

    const forbiddenAck = await new Promise<{ ok: boolean; error?: string; code?: string }>((resolve) => {
      aliceSocket.emit(
        "call:offer",
        {
          callId: "call-bad-room",
          roomId: unrelatedGroup.id,
          calleeUserId: bobAuth.user.id,
          offer: {
            type: "offer",
            sdp: "forbidden-offer"
          }
        },
        resolve
      );
    });

    expect(forbiddenAck.ok).toBe(false);
    expect(forbiddenAck.code).toBe("forbidden");

    aliceSocket.disconnect();
    bobSocket.disconnect();
    carolSocket.disconnect();
    await harness.close();
  });

  test("rejects unsupported files, expires messages, and removes stored attachments", async () => {
    const harness = await createHarness();
    await bootstrap(harness.baseUrl);

    const alice = createClient(harness.baseUrl);
    await register(alice, "Alice");

    const rooms = await alice.json<{ rooms: RoomSummary[] }>("/api/rooms");
    const generalRoom = rooms.rooms[0];

    const badFormData = new FormData();
    badFormData.set("text", "Это не поддерживается");
    badFormData.set("file", new Blob(["binary"], { type: "application/x-msdownload" }), "tool.exe");

    const badUpload = await alice.request(`/api/rooms/${generalRoom.id}/messages`, {
      method: "POST",
      body: badFormData
    });
    expect(badUpload.status).toBe(400);

    const goodFormData = new FormData();
    goodFormData.set("text", "Фото на память");
    goodFormData.set(
      "file",
      new Blob([
        Uint8Array.from([
          0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
          0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
          0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
          0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
          0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41,
          0x54, 0x78, 0x9c, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
          0x00, 0x03, 0x01, 0x01, 0x00, 0xc9, 0xfe, 0x92,
          0xef, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
          0x44, 0xae, 0x42, 0x60, 0x82
        ])
      ], { type: "image/png" }),
      "pixel.png"
    );

    const uploadResponse = await alice.request(`/api/rooms/${generalRoom.id}/messages`, {
      method: "POST",
      body: goodFormData
    });
    expect(uploadResponse.status).toBe(201);
    const uploaded = (await uploadResponse.json()) as MessageView;
    expect(uploaded.attachment).not.toBeNull();

    const attachmentResponse = await alice.request(uploaded.attachment!.url);
    expect(attachmentResponse.status).toBe(200);
    const imageBytes = new Uint8Array(await attachmentResponse.arrayBuffer());
    expect(imageBytes[0]).toBe(0x89);

    harness.setTime(new Date("2026-06-15T12:30:00.000Z"));
    await harness.cleanupExpiredData();

    const history = await alice.json<{ messages: MessageView[] }>(`/api/rooms/${generalRoom.id}/messages`);
    expect(history.messages).toHaveLength(0);

    const expiredAttachment = await alice.request(uploaded.attachment!.url);
    expect(expiredAttachment.status).toBe(404);

    await harness.close();
  });

  test("cleans active calls on disconnect and marks peer unavailable", async () => {
    const harness = await createHarness();
    await bootstrap(harness.baseUrl);

    const alice = createClient(harness.baseUrl);
    const bob = createClient(harness.baseUrl);

    const aliceAuth = (await register(alice, "Alice")).data as AuthResponse;
    const bobAuth = (await register(bob, "Bob")).data as AuthResponse;

    await alice.request("/api/friend-requests", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        publicId: bobAuth.user.publicId
      })
    });

    const bobMe = (await bob.json<AuthResponse>("/api/me")) as AuthResponse;
    await bob.request(`/api/friend-requests/${bobMe.incomingFriendRequests[0]!.id}/accept`, {
      method: "POST"
    });

    const directRoom = (await alice.json<RoomSummary>("/api/direct-rooms", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        userId: bobAuth.user.id
      })
    })) as RoomSummary;

    const aliceSocket = await connectSocket(harness.baseUrl, alice.cookie);
    const bobSocket = await connectSocket(harness.baseUrl, bob.cookie);

    const unavailablePromise = new Promise<{ reason: string }>((resolve) => {
      aliceSocket.once("call:hangup", resolve);
    });

    const offerAck = await new Promise<{ ok: boolean; error?: string }>((resolve) => {
      aliceSocket.emit(
        "call:offer",
        {
          callId: "call-disconnect",
          roomId: directRoom.id,
          calleeUserId: bobAuth.user.id,
          offer: {
            type: "offer",
            sdp: "disconnect-offer"
          }
        },
        resolve
      );
    });

    expect(offerAck.ok).toBe(true);
    bobSocket.disconnect();

    const unavailablePayload = await unavailablePromise;
    expect(unavailablePayload.reason).toBe("unavailable");

    const staleHangupAck = await new Promise<{ ok: boolean; error?: string; code?: string }>((resolve) => {
      aliceSocket.emit(
        "call:hangup",
        {
          callId: "call-disconnect",
          roomId: directRoom.id
        },
        resolve
      );
    });

    expect(staleHangupAck.ok).toBe(false);
    expect(staleHangupAck.code).toBe("not-found");

    aliceSocket.disconnect();
    await harness.close();
  });

  test("serves env-driven RTC config and blocks insecure protected transport", async () => {
    await withEnv(
      {
        RTC_STUN_URLS: "stun:stun.cocoon.test:3478",
        RTC_TURN_URLS: "turns:turn.cocoon.test:5349?transport=tcp",
        RTC_TURN_USERNAME: "cocoon-user",
        RTC_TURN_CREDENTIAL: "cocoon-secret",
        RTC_REQUIRE_TLS: undefined,
        CALL_TECHNICAL_LOGS: "false"
      },
      async () => {
        const harness = await createHarness();
        await bootstrap(harness.baseUrl);

        const alice = createClient(harness.baseUrl);
        await register(alice, "Alice");

        const config = (await alice.json<CallConfigResponse>("/api/call-config")) as CallConfigResponse;
        expect(config.iceServers).toEqual([
          { urls: "stun:stun.cocoon.test:3478" },
          {
            urls: "turns:turn.cocoon.test:5349?transport=tcp",
            username: "cocoon-user",
            credential: "cocoon-secret"
          }
        ]);

        await harness.close();
      }
    );

    await withEnv(
      {
        RTC_STUN_URLS: "stun:stun.cocoon.test:3478",
        RTC_TURN_URLS: "turns:turn.cocoon.test:5349?transport=tcp",
        RTC_TURN_USERNAME: "cocoon-user",
        RTC_TURN_CREDENTIAL: "cocoon-secret",
        RTC_REQUIRE_TLS: "true"
      },
      async () => {
        const harness = await createHarness();
        await bootstrap(harness.baseUrl);

        const alice = createClient(harness.baseUrl);
        await register(alice, "Alice");

        const response = await alice.request("/api/call-config");
        expect(response.status).toBe(426);

        await harness.close();
      }
    );
  });

  test("registers and unregisters mobile push tokens per user", async () => {
    const harness = await createHarness();
    await bootstrap(harness.baseUrl);

    const alice = createClient(harness.baseUrl);
    await register(alice, "Alice");

    const created = await alice.request("/api/push/register", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        token: "expo-token-1234567890abcdef",
        platform: "ios",
        appVersion: "1.0.0",
        deviceName: "iPhone семьи"
      })
    });

    expect(created.status).toBe(201);
    const createdPayload = (await created.json()) as PushStatusResponse;
    expect(createdPayload.enabled).toBe(true);
    expect(createdPayload.registrations).toHaveLength(1);
    expect(createdPayload.registrations[0]?.platform).toBe("ios");

    const status = (await alice.json<PushStatusResponse>("/api/push/status")) as PushStatusResponse;
    expect(status.registrations).toHaveLength(1);
    expect(status.registrations[0]?.deviceName).toBe("iPhone семьи");

    const removed = await alice.request("/api/push/unregister", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        token: "expo-token-1234567890abcdef"
      })
    });

    expect(removed.status).toBe(200);
    const removedPayload = (await removed.json()) as PushStatusResponse;
    expect(removedPayload.registrations).toHaveLength(0);

    await harness.close();
  });

  test("invalidates the session after logout", async () => {
    const harness = await createHarness();
    await bootstrap(harness.baseUrl);

    const alice = createClient(harness.baseUrl);
    await register(alice, "Alice");

    const logoutResponse = await alice.request("/api/auth/logout", {
      method: "POST"
    });
    expect(logoutResponse.status).toBe(200);

    const me = await alice.request("/api/me");
    expect(me.status).toBe(401);

    await harness.close();
  });

  test("updates editable profile fields", async () => {
    const harness = await createHarness();
    await bootstrap(harness.baseUrl);

    const alice = createClient(harness.baseUrl);
    await register(alice, "Alice");

    const updateResponse = await alice.request("/api/me/profile", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        nickname: "Alice Prime",
        about: "Семейный координатор"
      })
    });

    expect(updateResponse.status).toBe(200);
    const payload = (await updateResponse.json()) as AuthResponse;
    expect(payload.user.nickname).toBe("Alice Prime");
    expect(payload.user.about).toBe("Семейный координатор");

    await harness.close();
  });
});
