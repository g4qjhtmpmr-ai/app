export interface SpaceView {
  id: number;
  name: string;
  messageTtlHours: number;
}

export interface UserView {
  id: string;
  publicId: string;
  nickname: string;
  about: string;
  lastSeenAt: string;
}

export type RoomMemberRole = "admin" | "basic" | "reader";

export interface RoomMemberView {
  userId: string;
  publicId: string;
  nickname: string;
  role: RoomMemberRole;
  joinedAt: string;
}

export interface FriendRequestView {
  id: string;
  user: UserView;
  createdAt: string;
}

export interface FriendLookupResponse {
  user: UserView | null;
  isContact: boolean;
  hasIncomingRequest: boolean;
  hasOutgoingRequest: boolean;
}

export interface AttachmentView {
  id: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  originalName: string;
}

export interface MessageView {
  id: string;
  roomId: string;
  authorId: string;
  authorNickname: string;
  text: string;
  createdAt: string;
  expiresAt: string;
  attachment: AttachmentView | null;
}

export interface RoomSummary {
  id: string;
  title: string;
  isGeneral: boolean;
  isDirect: boolean;
  createdAt: string;
  joinKey: string | null;
  currentUserRole: RoomMemberRole | null;
  canManageMembers: boolean;
  canSendMessages: boolean;
  canInviteMembers: boolean;
  members: RoomMemberView[];
  memberIds: string[];
  memberNames: string[];
  lastMessage: MessageView | null;
}

export interface BootstrapStatusResponse {
  bootstrapped: boolean;
  space: SpaceView | null;
}

export interface AuthResponse {
  user: UserView;
  space: SpaceView;
  users: UserView[];
  contactIds: string[];
  incomingFriendRequests: FriendRequestView[];
  outgoingFriendRequests: FriendRequestView[];
  onlineUserIds: string[];
}

export interface RoomsResponse {
  rooms: RoomSummary[];
}

export interface MessagesResponse {
  messages: MessageView[];
}

export interface RoomCreateRequest {
  title: string;
}

export interface RoomJoinRequest {
  joinKey: string;
}

export interface DirectRoomCreateRequest {
  userId: string;
}

export interface ContactCreateRequest {
  userId: string;
}

export interface FriendRequestCreateRequest {
  publicId: string;
}

export interface BootstrapRequest {
  name: string;
  messageTtlHours: number;
}

export interface RegisterRequest {
  nickname: string;
  password: string;
}

export interface LoginRequest {
  nickname: string;
  password: string;
}

export interface ProfileUpdateRequest {
  nickname: string;
  about: string;
}

export interface RoomMemberRoleUpdateRequest {
  role: RoomMemberRole;
}

export interface SocketPresencePayload {
  onlineUserIds: string[];
}

export interface SocketMessageExpiredPayload {
  roomId: string;
  messageId: string;
}

export interface SocketMessageReceivedPayload {
  roomId: string;
  message: MessageView;
}

export interface RtcIceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface SessionDescriptionPayload {
  type: "offer" | "answer";
  sdp: string;
}

export interface IceCandidatePayload {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  usernameFragment?: string | null;
}

export interface IncomingCallPayload {
  callId: string;
  roomId: string;
  caller: UserView;
  offer: SessionDescriptionPayload;
}

export interface CallOfferPayload {
  callId: string;
  roomId: string;
  calleeUserId: string;
  offer: SessionDescriptionPayload;
}

export interface CallAnswerPayload {
  callId: string;
  roomId: string;
  answer: SessionDescriptionPayload;
}

export interface CallIceCandidatePayload {
  callId: string;
  roomId: string;
  candidate: IceCandidatePayload;
}

export interface CallEndedPayload {
  callId: string;
  roomId: string;
  reason: "hangup" | "decline" | "timeout" | "unavailable" | "error";
}

export interface CallBusyPayload {
  callId: string;
  roomId: string;
  reason: "busy";
}

export interface CallConfigResponse {
  iceServers: RtcIceServerConfig[];
}

export type MobilePlatform = "ios" | "android" | "web";

export interface PushRegistrationRequest {
  token: string;
  platform: MobilePlatform;
  appVersion?: string;
  deviceName?: string;
}

export interface PushRegistrationStatus {
  platform: MobilePlatform;
  tokenPreview: string;
  registeredAt: string;
  appVersion: string | null;
  deviceName: string | null;
}

export interface PushStatusResponse {
  enabled: boolean;
  registrations: PushRegistrationStatus[];
}
