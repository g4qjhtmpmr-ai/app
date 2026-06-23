import {
  startTransition,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState
} from "react";
import {
  Avatar,
  Chip,
  IconButton,
  InputAdornment,
  Paper,
  Switch,
  TextField,
  Tooltip
} from "@mui/material";
import ChatRoundedIcon from "@mui/icons-material/ChatRounded";
import ContactsRoundedIcon from "@mui/icons-material/ContactsRounded";
import NotificationsActiveRoundedIcon from "@mui/icons-material/NotificationsActiveRounded";
import FolderRoundedIcon from "@mui/icons-material/FolderRounded";
import CallRoundedIcon from "@mui/icons-material/CallRounded";
import SettingsRoundedIcon from "@mui/icons-material/SettingsRounded";
import SearchRoundedIcon from "@mui/icons-material/SearchRounded";
import KeyRoundedIcon from "@mui/icons-material/KeyRounded";
import LogoutRoundedIcon from "@mui/icons-material/LogoutRounded";
import ShieldRoundedIcon from "@mui/icons-material/ShieldRounded";
import PaletteRoundedIcon from "@mui/icons-material/PaletteRounded";
import LanguageRoundedIcon from "@mui/icons-material/LanguageRounded";
import GraphicEqRoundedIcon from "@mui/icons-material/GraphicEqRounded";
import StorageRoundedIcon from "@mui/icons-material/StorageRounded";
import DevicesRoundedIcon from "@mui/icons-material/DevicesRounded";
import AutoAwesomeRoundedIcon from "@mui/icons-material/AutoAwesomeRounded";
import HelpRoundedIcon from "@mui/icons-material/HelpRounded";
import PersonRoundedIcon from "@mui/icons-material/PersonRounded";
import ArrowForwardIosRoundedIcon from "@mui/icons-material/ArrowForwardIosRounded";
import GroupRoundedIcon from "@mui/icons-material/GroupRounded";
import AlternateEmailRoundedIcon from "@mui/icons-material/AlternateEmailRounded";
import AttachFileRoundedIcon from "@mui/icons-material/AttachFileRounded";
import InsertPhotoRoundedIcon from "@mui/icons-material/InsertPhotoRounded";
import InsertDriveFileRoundedIcon from "@mui/icons-material/InsertDriveFileRounded";
import PhotoCameraRoundedIcon from "@mui/icons-material/PhotoCameraRounded";
import VideocamRoundedIcon from "@mui/icons-material/VideocamRounded";
import ChecklistRoundedIcon from "@mui/icons-material/ChecklistRounded";
import LocationOnRoundedIcon from "@mui/icons-material/LocationOnRounded";
import CardGiftcardRoundedIcon from "@mui/icons-material/CardGiftcardRounded";
import SentimentSatisfiedRoundedIcon from "@mui/icons-material/SentimentSatisfiedRounded";
import MicRoundedIcon from "@mui/icons-material/MicRounded";
import MicOffRoundedIcon from "@mui/icons-material/MicOffRounded";
import VolumeUpRoundedIcon from "@mui/icons-material/VolumeUpRounded";
import VolumeOffRoundedIcon from "@mui/icons-material/VolumeOffRounded";
import CallEndRoundedIcon from "@mui/icons-material/CallEndRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import PauseRoundedIcon from "@mui/icons-material/PauseRounded";
import SendRoundedIcon from "@mui/icons-material/SendRounded";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import StopRoundedIcon from "@mui/icons-material/StopRounded";
import { App as CapacitorApp } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import {
  PushNotifications,
  type ActionPerformed,
  type Token
} from "@capacitor/push-notifications";
import { io, type Socket } from "socket.io-client";

import { Button } from "@/components/ui/button";
import type {
  AttachmentView,
  AuthResponse,
  CallAnswerPayload,
  CallBusyPayload,
  CallConfigResponse,
  CallEndedPayload,
  CallIceCandidatePayload,
  CallOfferPayload,
  BootstrapStatusResponse,
  FriendLookupResponse,
  IceCandidatePayload,
  IncomingCallPayload,
  MessageView,
  ProfileUpdateRequest,
  PushStatusResponse,
  RoomMemberRole,
  RoomMemberRoleUpdateRequest,
  RoomJoinRequest,
  SessionDescriptionPayload,
  RoomSummary,
  RoomsResponse,
  SocketMessageExpiredPayload,
  SocketMessageReceivedPayload,
  SocketPresencePayload,
  UserView
} from "../shared";

type Mode = "loading" | "bootstrap" | "auth" | "chat";
type AuthTab = "login" | "register";
type SidebarSection = "chats" | "contacts" | "requests" | "rooms" | "calls" | "settings";
type ChatFolder = "all" | "direct" | "group";
type CallUiStatus = "idle" | "outgoing" | "incoming" | "active";
type ComposerRecordingMode = "idle" | "voice" | "video-note";
type SettingsPane = (typeof settingsSections)[number]["id"];
type ThemePresetId = "midnight" | "aurora" | "ember" | "pearl" | "forest" | "rose";

const BRAND_NAME = "Cocoon";
const BRAND_TAGLINE = "Закрытый круг для своих";
const BRAND_DESCRIPTION = "Локальные чаты, голос и комнаты с собственным ритмом и приватным стилем.";
const QUICK_EMOJIS = ["🙂", "❤️", "👍", "🔥", "😂", "🙏"];
const PRESENCE_OFFLINE_GRACE_MS = 5_000;
const PRESENCE_REFRESH_MS = 500;
const isNativeShell = Capacitor.isNativePlatform();
const nativePlatform = (Capacitor.getPlatform() as "ios" | "android" | "web") ?? "web";

interface SocketAckResponse {
  ok: boolean;
  error?: string;
  code?: "busy" | "forbidden" | "invalid" | "timeout" | "not-found" | "unavailable";
}

interface CallState {
  status: CallUiStatus;
  callId: string | null;
  roomId: string | null;
  peer: UserView | null;
  startedAt: string | null;
  muted: boolean;
}

interface ApiError {
  error: string;
}

const settingsSections = [
  { id: "general", label: "Общие", value: "Защита и поведение", accent: "slate", icon: SettingsRoundedIcon },
  { id: "sound", label: "Уведомления и звук", value: "Тихий режим семьи", accent: "coral", icon: GraphicEqRoundedIcon },
  { id: "privacy", label: "Конфиденциальность", value: "Friend ID, ключи комнат и звонки", accent: "blue", icon: ShieldRoundedIcon },
  { id: "storage", label: "Данные и память", value: "TTL и локальные фото", accent: "green", icon: StorageRoundedIcon },
  { id: "sessions", label: "Активные сессии", value: "Текущее устройство", accent: "amber", icon: DevicesRoundedIcon },
  { id: "theme", label: "Оформление", value: "Cocoon Midnight", accent: "cyan", icon: PaletteRoundedIcon },
  { id: "language", label: "Язык", value: "Русский", accent: "violet", icon: LanguageRoundedIcon },
  { id: "emoji", label: "Стикеры и эмодзи", value: "Минималистичный набор", accent: "orange", icon: AutoAwesomeRoundedIcon },
  { id: "folders", label: "Папки с чатами", value: "Личные и группы отдельно", accent: "pink", icon: FolderRoundedIcon },
  { id: "premium", label: "Cocoon Signature", value: "Без рекламы, локально", accent: "gradient", icon: AutoAwesomeRoundedIcon },
  { id: "faq", label: "Помощь", value: "FAQ и безопасность семьи", accent: "ice", icon: HelpRoundedIcon }
] as const;

const defaultSettingsValues = {
  powerSaving: false,
  spelling: false,
  grammar: false,
  autocorrect: false,
  emojiSidebar: false,
  emojiReplace: true,
  largeEmoji: true,
  callsTab: true,
  menuButton: true,
  chatPreview: false,
  copyFormatting: true,
  highQualityPhoto: false,
  themePreset: "midnight" as ThemePresetId,
  searchSuggestions: true,
  enterToSend: true,
  cloudPassword: true,
  passcode: false,
  autoDeleteMessages: false,
  deleteDrafts: false
};

type SettingsValueKey = Exclude<keyof typeof defaultSettingsValues, "themePreset">;

const cocoonPrivacyRules = [
  ["Поиск друзей", "Только по Friend ID"],
  ["Новые контакты", "Только после подтверждения"],
  ["Вход в групповые комнаты", "Только по ключу комнаты"],
  ["Показ ключа комнаты", "Только участникам с правом приглашать"],
  ["Личные звонки", "Только между подтверждёнными контактами"],
  ["Онлайн-статус", "Пока приложение или вкладка открыты"],
  ["Содержимое звонков", "Не хранится в базе и истории чата"],
  ["Псевдоним и описание", "Без телефона и email"]
] as const;

const callPrivacyRows = [
  ["Шифрование медиа", "WebRTC E2E"],
  ["История звонков", "Не сохраняется"],
  ["Запись и аналитика", "Отключены"],
  ["Браузерное хранилище", "Не используется для звонков"]
] as const;

const cocoonSessionPrivacyRows = [
  ["Текущая сессия", "Запоминается на этом устройстве"],
  ["Push на мобильном", "Только после разрешения устройства"],
  ["Активные устройства", "Показываются в разделе сессий"]
] as const;

const themePresets: Array<{
  id: ThemePresetId;
  label: string;
  mood: string;
  previewClassName: string;
}> = [
  { id: "midnight", label: "Cocoon Midnight", mood: "Глубокий сине-графитовый", previewClassName: "theme-swatch-midnight" },
  { id: "aurora", label: "Aurora Glass", mood: "Ледяной северный свет", previewClassName: "theme-swatch-aurora" },
  { id: "ember", label: "Ember Signal", mood: "Тёплый янтарь и медь", previewClassName: "theme-swatch-ember" },
  { id: "pearl", label: "Pearl Mist", mood: "Светлый премиальный фарфор", previewClassName: "theme-swatch-pearl" },
  { id: "forest", label: "Forest Cipher", mood: "Тихий хвойный зелёный", previewClassName: "theme-swatch-forest" },
  { id: "rose", label: "Rose Afterglow", mood: "Розовый вечерний люкс", previewClassName: "theme-swatch-rose" }
];

function BrandMark({ size = 44 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      className="brand-mark-svg"
      height={size}
      viewBox="0 0 120 120"
      width={size}
    >
      <defs>
        <linearGradient id="cocoon-bg" x1="0%" x2="100%" y1="0%" y2="100%">
          <stop offset="0%" stopColor="#7bd5ff" />
          <stop offset="48%" stopColor="#4ea4ff" />
          <stop offset="100%" stopColor="#8b6ce2" />
        </linearGradient>
        <linearGradient id="cocoon-core" x1="0%" x2="100%" y1="0%" y2="100%">
          <stop offset="0%" stopColor="#f3fbff" />
          <stop offset="100%" stopColor="#d7ebff" />
        </linearGradient>
      </defs>
      <rect fill="url(#cocoon-bg)" height="120" rx="34" width="120" />
      <path
        d="M34 38c0-6.627 5.373-12 12-12h28c6.627 0 12 5.373 12 12v15c0 6.627-5.373 12-12 12H59.5L46 86V65h0c-6.627 0-12-5.373-12-12V38Z"
        fill="url(#cocoon-core)"
        opacity="0.98"
      />
      <path
        d="M54 56c0-6.627 5.373-12 12-12h16c6.627 0 12 5.373 12 12v11c0 6.627-5.373 12-12 12h-9.243L65 92V79h1c-6.627 0-12-5.373-12-12V56Z"
        fill="#132130"
        opacity="0.9"
      />
      <circle cx="57" cy="50" fill="#3e7dbe" r="4.6" />
      <circle cx="71" cy="50" fill="#3e7dbe" r="4.6" />
      <circle cx="74" cy="62" fill="#c9e2ff" r="4.1" />
      <circle cx="86" cy="62" fill="#c9e2ff" r="4.1" />
    </svg>
  );
}

async function api<T>(input: RequestInfo, init?: RequestInit): Promise<T> {
  const response = await fetch(input, {
    credentials: "include",
    ...init
  });

  if (!response.ok) {
    const data = (await response.json().catch(() => ({ error: "Неизвестная ошибка" }))) as ApiError;
    throw new Error(data.error || "Неизвестная ошибка");
  }

  return (await response.json()) as T;
}

function formatExpiry(expiresAt: string, nowMs: number): string {
  const diffMs = new Date(expiresAt).getTime() - nowMs;
  const diffMinutes = Math.max(0, Math.round(diffMs / 1000 / 60));
  if (diffMinutes < 1) {
    return "исчезает сейчас";
  }
  if (diffMinutes < 60) {
    return `исчезнет через ${diffMinutes} мин`;
  }
  const hours = Math.round(diffMinutes / 60);
  return `исчезнет через ${hours} ч`;
}

function formatMessageTime(isoDate: string): string {
  return new Intl.DateTimeFormat("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
    day: "2-digit",
    month: "2-digit"
  }).format(new Date(isoDate));
}

function formatShortPresence(online: boolean): string {
  return online ? "в сети" : "не в сети";
}

function areIdListsEqual(left: string[], right: string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }

  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }

  return true;
}

function formatRoleLabel(role: RoomMemberRole | null): string {
  switch (role) {
    case "admin":
      return "Админ";
    case "basic":
      return "Базовый";
    case "reader":
      return "Читатель";
    default:
      return "Нет роли";
  }
}

function getRoomTone(room: RoomSummary): "general" | "direct" | "group" {
  if (room.isGeneral) {
    return "general";
  }
  return room.isDirect ? "direct" : "group";
}

function getDirectPeerName(room: RoomSummary, currentUserId: string): string {
  const directPeer = room.memberNames.find((_, index) => room.memberIds[index] !== currentUserId);
  return directPeer ?? room.title;
}

function getAvatarLabel(value: string): string {
  const parts = value
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (parts.length === 0) {
    return "?";
  }

  if (parts.length === 1) {
    return parts[0]!.slice(0, 2).toUpperCase();
  }

  return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
}

function createIdleCallState(): CallState {
  return {
    status: "idle",
    callId: null,
    roomId: null,
    peer: null,
    startedAt: null,
    muted: false
  };
}

function formatCallDuration(startedAt: string, nowMs: number): string {
  const seconds = Math.max(0, Math.floor((nowMs - new Date(startedAt).getTime()) / 1000));
  const minutes = Math.floor(seconds / 60);
  const restSeconds = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(restSeconds).padStart(2, "0")}`;
}

function pickSupportedRecorderMimeType(candidates: string[]): string | null {
  if (typeof MediaRecorder === "undefined") {
    return null;
  }

  if (typeof MediaRecorder.isTypeSupported !== "function") {
    return candidates[0] ?? null;
  }

  return candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate)) ?? null;
}

function prefersAppleMediaFormats(): boolean {
  if (typeof navigator === "undefined") {
    return false;
  }

  return /AppleWebKit/i.test(navigator.userAgent) && !/Android/i.test(navigator.userAgent);
}

function getRecordingMimeCandidates(mode: Exclude<ComposerRecordingMode, "idle">): string[] {
  if (mode === "voice") {
    return prefersAppleMediaFormats()
      ? ["audio/mp4", "audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/webm"]
      : ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
  }

  return prefersAppleMediaFormats()
    ? ["video/mp4", "video/webm;codecs=vp8,opus", "video/webm"]
    : ["video/webm;codecs=vp8,opus", "video/webm", "video/mp4"];
}

function getRecordedFileExtension(mimeType: string, fallback: "webm" | "mp4" = "webm"): string {
  if (mimeType.includes("mpeg")) {
    return "mp3";
  }

  if (mimeType.includes("ogg")) {
    return "ogg";
  }

  if (mimeType.includes("aac")) {
    return "aac";
  }

  if (mimeType.startsWith("audio/") && mimeType.includes("mp4")) {
    return "m4a";
  }

  if (mimeType.includes("mp4")) {
    return "mp4";
  }

  return fallback;
}

function isAudioAttachment(attachment: AttachmentView): boolean {
  return attachment.mimeType.startsWith("audio/");
}

function isVideoNoteAttachment(attachment: AttachmentView): boolean {
  return attachment.mimeType.startsWith("video/") && attachment.originalName.startsWith("video-note-");
}

function formatRecordingDuration(startedAtMs: number, nowMs: number): string {
  const seconds = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
  const minutes = Math.floor(seconds / 60);
  const restSeconds = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(restSeconds).padStart(2, "0")}`;
}

function formatMediaDuration(durationSeconds: number): string {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return "00:00";
  }

  const seconds = Math.floor(durationSeconds);
  const minutes = Math.floor(seconds / 60);
  const restSeconds = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(restSeconds).padStart(2, "0")}`;
}

function VoiceNoteBubble({ attachment }: { attachment: AttachmentView }) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);

  function togglePlayback() {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }

    if (audio.paused) {
      void audio.play();
    } else {
      audio.pause();
    }
  }

  function seekTo(value: number) {
    const audio = audioRef.current;
    if (!audio) {
      return;
    }

    audio.currentTime = value;
    setCurrentTime(value);
  }

  return (
    <div className="voice-note-bubble">
      <button className="voice-note-play" onClick={togglePlayback} type="button">
        {playing ? <PauseRoundedIcon /> : <PlayArrowRoundedIcon />}
      </button>
      <div className="voice-note-wave" aria-hidden="true">
        {Array.from({ length: 22 }, (_, index) => (
          <span key={index} style={{ ["--bar" as string]: `${(index % 7) + 2}` }} />
        ))}
      </div>
      <input
        aria-label="Позиция голосового сообщения"
        className="voice-note-range"
        max={duration || 0}
        min={0}
        onChange={(event) => seekTo(Number(event.target.value))}
        step="0.1"
        type="range"
        value={Math.min(currentTime, duration || currentTime)}
      />
      <span className="voice-note-time">{formatMediaDuration(playing ? currentTime : duration || currentTime)}</span>
      <audio
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        preload="metadata"
        ref={audioRef}
      >
        <source src={attachment.url} type={attachment.mimeType} />
      </audio>
    </div>
  );
}

function VideoNoteBubble({ attachment }: { attachment: AttachmentView }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);

  function togglePlayback() {
    const video = videoRef.current;
    if (!video) {
      return;
    }

    if (video.paused) {
      void video.play();
    } else {
      video.pause();
    }
  }

  return (
    <button className="video-note-bubble" onClick={togglePlayback} type="button">
      <video
        onEnded={() => setPlaying(false)}
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        playsInline
        preload="metadata"
        ref={videoRef}
      >
        <source src={attachment.url} type={attachment.mimeType} />
      </video>
      {!playing ? (
        <span className="video-note-play">
          <PlayArrowRoundedIcon />
        </span>
      ) : null}
    </button>
  );
}

export function App() {
  const [mode, setMode] = useState<Mode>("loading");
  const [authTab, setAuthTab] = useState<AuthTab>("register");
  const [sidebarSection, setSidebarSection] = useState<SidebarSection>("chats");
  const [chatFolder, setChatFolder] = useState<ChatFolder>("all");
  const [settingsPane, setSettingsPane] = useState<SettingsPane>("general");
  const [settingsValues, setSettingsValues] = useState(defaultSettingsValues);
  const [spaceName, setSpaceName] = useState("Домашний круг");
  const [ttlHours, setTtlHours] = useState(24);
  const [nickname, setNickname] = useState("");
  const [password, setPassword] = useState("");
  const [session, setSession] = useState<AuthResponse | null>(null);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(null);
  const [messagesByRoom, setMessagesByRoom] = useState<Record<string, MessageView[]>>({});
  const [messageText, setMessageText] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [recordingMode, setRecordingMode] = useState<ComposerRecordingMode>("idle");
  const [recordingStartedAt, setRecordingStartedAt] = useState<number | null>(null);
  const [recordingTick, setRecordingTick] = useState(Date.now());
  const [callSpeakerEnabled, setCallSpeakerEnabled] = useState(true);
  const [callVolume, setCallVolume] = useState(92);
  const [roomTitle, setRoomTitle] = useState("");
  const [roomJoinKey, setRoomJoinKey] = useState("");
  const [chatSearch, setChatSearch] = useState("");
  const [friendIdQuery, setFriendIdQuery] = useState("");
  const [friendLookup, setFriendLookup] = useState<FriendLookupResponse | null>(null);
  const [attachmentMenuOpen, setAttachmentMenuOpen] = useState(false);
  const [emojiMenuOpen, setEmojiMenuOpen] = useState(false);
  const [profileNickname, setProfileNickname] = useState("");
  const [profileAbout, setProfileAbout] = useState("");
  const [editingProfile, setEditingProfile] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [bootstrapSubmitting, setBootstrapSubmitting] = useState(false);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const [lookupSubmitting, setLookupSubmitting] = useState(false);
  const [friendRequestSubmitting, setFriendRequestSubmitting] = useState(false);
  const [friendDecisionId, setFriendDecisionId] = useState<string | null>(null);
  const [roomCreating, setRoomCreating] = useState(false);
  const [roomJoining, setRoomJoining] = useState(false);
  const [openingDirectChatUserId, setOpeningDirectChatUserId] = useState<string | null>(null);
  const [messageSubmitting, setMessageSubmitting] = useState(false);
  const [profileSubmitting, setProfileSubmitting] = useState(false);
  const [memberActionKey, setMemberActionKey] = useState<string | null>(null);
  const [loadingRoomId, setLoadingRoomId] = useState<string | null>(null);
  const [countdownTick, setCountdownTick] = useState(Date.now());
  const [presenceTick, setPresenceTick] = useState(Date.now());
  const [callState, setCallState] = useState<CallState>(() => createIdleCallState());
  const [callError, setCallError] = useState("");
  const [callConfigError, setCallConfigError] = useState("");
  const [pushStatus, setPushStatus] = useState<PushStatusResponse>({ enabled: false, registrations: [] });
  const [pushPermissionState, setPushPermissionState] = useState<"unknown" | "granted" | "denied" | "prompt">("unknown");
  const [callTick, setCallTick] = useState(Date.now());

  const currentRoomIdRef = useRef<string | null>(null);
  const socketRef = useRef<Socket | null>(null);
  const lastOnlineAtRef = useRef<Map<string, number>>(new Map());
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messageStreamRef = useRef<HTMLElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const recordingPreviewVideoRef = useRef<HTMLVideoElement | null>(null);
  const callDisconnectTimerRef = useRef<number | null>(null);
  const callStateRef = useRef<CallState>(createIdleCallState());
  const pendingIncomingOfferRef = useRef<IncomingCallPayload | null>(null);
  const peerConnectionRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const iceServersRef = useRef<RTCIceServer[]>([{ urls: "stun:stun.l.google.com:19302" }]);
  const registeredPushTokenRef = useRef<string | null>(null);

  const currentUserId = session?.user.id ?? null;
  const currentRoom = rooms.find((room) => room.id === selectedRoomId) ?? null;
  const currentMessages = selectedRoomId ? messagesByRoom[selectedRoomId] : undefined;
  const hasCurrentRoomHistory = selectedRoomId ? selectedRoomId in messagesByRoom : false;
  const isCurrentRoomLoading = selectedRoomId !== null && loadingRoomId === selectedRoomId;
  const isRecording = recordingMode !== "idle";
  const onlineUserIdSet = useMemo(() => {
    const onlineIds = new Set(session?.onlineUserIds ?? []);
    const nowMs = presenceTick;

    for (const userId of onlineIds) {
      lastOnlineAtRef.current.set(userId, nowMs);
    }

    for (const [userId, lastOnlineAt] of lastOnlineAtRef.current.entries()) {
      if (nowMs - lastOnlineAt <= PRESENCE_OFFLINE_GRACE_MS) {
        onlineIds.add(userId);
      } else {
        lastOnlineAtRef.current.delete(userId);
      }
    }

    return onlineIds;
  }, [presenceTick, session?.onlineUserIds]);

  const userById = useMemo(
    () => new Map((session?.users ?? []).map((user) => [user.id, user])),
    [session?.users]
  );

  const contactUsers = useMemo(
    () =>
      (session?.contactIds ?? [])
        .map((contactId) => userById.get(contactId))
        .filter((user): user is UserView => Boolean(user)),
    [session?.contactIds, userById]
  );

  const normalizedChatSearch = chatSearch.trim().toLowerCase();
  const directRooms = useMemo(() => rooms.filter((room) => room.isDirect), [rooms]);
  const groupRooms = useMemo(() => rooms.filter((room) => !room.isDirect), [rooms]);
  const filteredChatRooms = useMemo(() => {
    const baseRooms =
      chatFolder === "direct" ? directRooms : chatFolder === "group" ? groupRooms : rooms;

    if (!normalizedChatSearch) {
      return baseRooms;
    }

    return baseRooms.filter((room) => {
      const title = (room.isDirect && currentUserId ? getDirectPeerName(room, currentUserId) : room.title).toLowerCase();
      const preview = room.lastMessage?.text.toLowerCase() ?? "";
      const members = room.memberNames.join(" ").toLowerCase();
      return title.includes(normalizedChatSearch) || preview.includes(normalizedChatSearch) || members.includes(normalizedChatSearch);
    });
  }, [chatFolder, currentUserId, directRooms, groupRooms, normalizedChatSearch, rooms]);

  const filteredContacts = useMemo(() => {
    if (!normalizedChatSearch) {
      return contactUsers;
    }

    return contactUsers.filter((user) => `${user.nickname} ${user.publicId}`.toLowerCase().includes(normalizedChatSearch));
  }, [contactUsers, normalizedChatSearch]);

  const visibleGroupRooms = useMemo(() => {
    if (!normalizedChatSearch) {
      return groupRooms;
    }

    return groupRooms.filter((room) =>
      `${room.title} ${room.joinKey ?? ""} ${room.memberNames.join(" ")}`.toLowerCase().includes(normalizedChatSearch)
    );
  }, [groupRooms, normalizedChatSearch]);

  const directRoomsByUserId = useMemo(() => {
    if (!currentUserId) {
      return new Map<string, RoomSummary>();
    }

    return directRooms.reduce((map, room) => {
      const otherUserId = room.memberIds.find((memberId) => memberId !== currentUserId);
      if (otherUserId) {
        map.set(otherUserId, room);
      }
      return map;
    }, new Map<string, RoomSummary>());
  }, [currentUserId, directRooms]);

  const sidebarOnlineUsers = useMemo(() => {
    const users = session ? [session.user, ...contactUsers] : [];
    const uniqueUsers = new Map<string, UserView>();
    for (const user of users) {
      if (user.id === session?.user.id || onlineUserIdSet.has(user.id)) {
        uniqueUsers.set(user.id, user);
      }
    }
    return [...uniqueUsers.values()];
  }, [contactUsers, onlineUserIdSet, session?.user]);

  const incomingRequests = session?.incomingFriendRequests ?? [];
  const outgoingRequests = session?.outgoingFriendRequests ?? [];
  const currentDirectPeer =
    currentRoom?.isDirect && currentUserId
      ? currentRoom.memberIds
          .map((memberId) => userById.get(memberId))
          .find((user) => user && user.id !== currentUserId) ?? null
      : null;

  useEffect(() => {
    currentRoomIdRef.current = selectedRoomId;
  }, [selectedRoomId]);

  useEffect(() => {
    setProfileNickname(session?.user.nickname ?? "");
    setProfileAbout(session?.user.about ?? "");
  }, [session?.user.about, session?.user.nickname]);

  useEffect(() => {
    const savedSettings = window.localStorage.getItem("cocoon.settings");
    if (!savedSettings) {
      return;
    }

    try {
      setSettingsValues({
        ...defaultSettingsValues,
        ...(JSON.parse(savedSettings) as Partial<typeof defaultSettingsValues>)
      });
    } catch {
      window.localStorage.removeItem("cocoon.settings");
    }
  }, []);

  useEffect(() => {
    window.localStorage.setItem("cocoon.settings", JSON.stringify(settingsValues));
  }, [settingsValues]);

  useEffect(() => {
    document.documentElement.dataset.theme = settingsValues.themePreset;
  }, [settingsValues.themePreset]);

  useEffect(() => {
    callStateRef.current = callState;
  }, [callState]);

  useEffect(() => {
    if (!recordingStartedAt) {
      return;
    }

    const timer = window.setInterval(() => {
      setRecordingTick(Date.now());
    }, 500);

    return () => {
      window.clearInterval(timer);
    };
  }, [recordingStartedAt]);

  useEffect(() => {
    return () => {
      const activeRecorder = mediaRecorderRef.current;
      if (activeRecorder && activeRecorder.state !== "inactive") {
        activeRecorder.ondataavailable = null;
        activeRecorder.onstop = null;
        activeRecorder.onerror = null;
        activeRecorder.stop();
      }

      for (const track of recordingStreamRef.current?.getTracks() ?? []) {
        track.stop();
      }
      recordingStreamRef.current = null;
    };
  }, []);

  useEffect(() => {
    const previewElement = recordingPreviewVideoRef.current;
    if (!previewElement) {
      return;
    }

    if (recordingMode === "video-note" && recordingStreamRef.current) {
      previewElement.srcObject = recordingStreamRef.current;
      void previewElement.play().catch(() => undefined);
      return;
    }

    previewElement.srcObject = null;
  }, [recordingMode, recordingStartedAt]);

  useEffect(() => {
    const audio = remoteAudioRef.current;
    if (!audio) {
      return;
    }

    audio.muted = false;
    audio.volume = Math.min(1, Math.max(0, (callSpeakerEnabled ? callVolume : Math.min(callVolume, 34)) / 100));
    if (remoteStreamRef.current) {
      void audio.play().catch(() => undefined);
    }
  }, [callSpeakerEnabled, callVolume, callState.status]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setPresenceTick(Date.now());
    }, PRESENCE_REFRESH_MS);

    return () => {
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setCountdownTick(Date.now());
    }, 60_000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (callState.status !== "active") {
      return;
    }

    const timer = window.setInterval(() => {
      setCallTick(Date.now());
    }, 1_000);

    return () => {
      window.clearInterval(timer);
    };
  }, [callState.status]);

  function syncRemoteAudio(): void {
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = remoteStreamRef.current;
      remoteAudioRef.current.muted = false;
      remoteAudioRef.current.volume = Math.min(
        1,
        Math.max(0, (callSpeakerEnabled ? callVolume : Math.min(callVolume, 34)) / 100)
      );
      void remoteAudioRef.current.play().catch(() => undefined);
    }
  }

  function resetCallUi(): void {
    pendingIncomingOfferRef.current = null;
    setCallState(createIdleCallState());
    setCallSpeakerEnabled(true);
    setCallVolume(92);
  }

  function getCallAvailabilityError(): string | null {
    if (callConfigError) {
      return callConfigError;
    }

    if (iceServersRef.current.length === 0) {
      return "RTC-инфраструктура звонков пока недоступна.";
    }

    return null;
  }

  function cleanupCallResources(): void {
    if (callDisconnectTimerRef.current) {
      window.clearTimeout(callDisconnectTimerRef.current);
      callDisconnectTimerRef.current = null;
    }

    peerConnectionRef.current?.close();
    peerConnectionRef.current = null;

    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;

    remoteStreamRef.current?.getTracks().forEach((track) => track.stop());
    remoteStreamRef.current = null;

    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }
  }

  async function emitSocketAck(event: string, payload: unknown): Promise<SocketAckResponse> {
    const socket = socketRef.current;
    if (!socket) {
      return {
        ok: false,
        error: "Соединение с сервером недоступно",
        code: "unavailable"
      };
    }

    return new Promise<SocketAckResponse>((resolve) => {
      socket.emit(event, payload, (response: SocketAckResponse) => {
        resolve(response);
      });
    });
  }

  function buildPeerConnection(callId: string, roomId: string): RTCPeerConnection {
    const peerConnection = new RTCPeerConnection({
      iceServers: iceServersRef.current
    });

    remoteStreamRef.current = new MediaStream();
    syncRemoteAudio();

    peerConnection.ontrack = (event) => {
      if (!remoteStreamRef.current) {
        remoteStreamRef.current = new MediaStream();
      }

      for (const track of event.streams[0]?.getTracks() ?? []) {
        remoteStreamRef.current.addTrack(track);
      }
      syncRemoteAudio();
    };

    peerConnection.onicecandidate = (event) => {
      if (!event.candidate) {
        return;
      }

      const payload: CallIceCandidatePayload = {
        callId,
        roomId,
        candidate: {
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid,
          sdpMLineIndex: event.candidate.sdpMLineIndex,
          usernameFragment: event.candidate.usernameFragment ?? null
        }
      };
      void emitSocketAck("call:ice-candidate", payload);
    };

    peerConnection.onconnectionstatechange = () => {
      if (peerConnection.connectionState === "connected") {
        if (callDisconnectTimerRef.current) {
          window.clearTimeout(callDisconnectTimerRef.current);
          callDisconnectTimerRef.current = null;
        }
        setCallError("");
        return;
      }

      if (peerConnection.connectionState === "failed") {
        cleanupCallResources();
        resetCallUi();
        setCallError("Соединение потеряно. Попробуйте позвонить снова.");
        return;
      }

      if (peerConnection.connectionState === "disconnected" && !callDisconnectTimerRef.current) {
        callDisconnectTimerRef.current = window.setTimeout(() => {
          if (peerConnection.connectionState === "connected" || peerConnection.connectionState === "connecting") {
            callDisconnectTimerRef.current = null;
            return;
          }

          cleanupCallResources();
          resetCallUi();
          setCallError("Соединение потеряно. Попробуйте позвонить снова.");
        }, 10_000);
      }
    };

    peerConnectionRef.current = peerConnection;
    return peerConnection;
  }

  async function ensureLocalAudio(): Promise<MediaStream> {
    if (localStreamRef.current) {
      return localStreamRef.current;
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    localStreamRef.current = stream;
    return stream;
  }

  async function refreshRooms() {
    const data = await api<RoomsResponse>("/api/rooms");
    startTransition(() => {
      setRooms(data.rooms);
      if (selectedRoomId && !data.rooms.some((room) => room.id === selectedRoomId)) {
        setSelectedRoomId(data.rooms[0]?.id ?? null);
      }
    });
  }

  async function refreshSession() {
    try {
      const boot = await api<BootstrapStatusResponse>("/api/bootstrap");
      if (!boot.bootstrapped) {
        setMode("bootstrap");
        return;
      }

      try {
        const me = await api<AuthResponse>("/api/me");
        setSession(me);
        setMode("chat");
      } catch {
        setMode("auth");
      }
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Не удалось загрузить приложение");
      setMode("auth");
    }
  }

  async function loadMessages(roomId: string) {
    setLoadingRoomId(roomId);
    try {
      const data = await api<{ messages: MessageView[] }>(`/api/rooms/${roomId}/messages`);
      setMessagesByRoom((prev) => ({
        ...prev,
        [roomId]: data.messages
      }));
    } finally {
      setLoadingRoomId((current) => (current === roomId ? null : current));
    }
  }

  useEffect(() => {
    if (!session) {
      return;
    }

    let cancelled = false;
    void api<CallConfigResponse>("/api/call-config")
      .then((config) => {
        if (cancelled) {
          return;
        }

        iceServersRef.current = config.iceServers as RTCIceServer[];
        setCallConfigError(
          config.iceServers.length > 0 ? "" : "Защищённые звонки временно недоступны. Проверьте TURN/STUN и HTTPS/WSS."
        );
      })
      .catch((configError) => {
        if (cancelled) {
          return;
        }

        iceServersRef.current = [];
        setCallConfigError(
          configError instanceof Error
            ? configError.message
            : "Не удалось загрузить защищённую конфигурацию звонков."
        );
      });

    return () => {
      cancelled = true;
    };
  }, [currentUserId]);

  useEffect(() => {
    if (!session) {
      setPushStatus({ enabled: false, registrations: [] });
      registeredPushTokenRef.current = null;
      return;
    }

    let cancelled = false;
    void api<PushStatusResponse>("/api/push/status")
      .then((status) => {
        if (cancelled) {
          return;
        }
        setPushStatus(status);
      })
      .catch(() => {
        if (cancelled) {
          return;
        }
        setPushStatus({ enabled: false, registrations: [] });
      });

    return () => {
      cancelled = true;
    };
  }, [currentUserId, session]);

  useEffect(() => {
    void refreshSession();
  }, []);

  useEffect(() => {
    if (mode === "chat" && session) {
      void refreshRooms();
    }
  }, [mode, currentUserId]);

  useEffect(() => {
    if (selectedRoomId) {
      void loadMessages(selectedRoomId);
    }
  }, [selectedRoomId]);

  useEffect(() => {
    const stream = messageStreamRef.current;
    if (!stream || !selectedRoomId || !hasCurrentRoomHistory) {
      return;
    }

    stream.scrollTo({
      top: stream.scrollHeight,
      behavior: "smooth"
    });
  }, [hasCurrentRoomHistory, selectedRoomId, currentMessages?.length]);

  const handleSocketMessage = useEffectEvent((payload: SocketMessageReceivedPayload) => {
    setMessagesByRoom((prev) => {
      const existing = prev[payload.roomId] ?? [];
      if (existing.some((message) => message.id === payload.message.id)) {
        return prev;
      }

      return {
        ...prev,
        [payload.roomId]: [...existing, payload.message]
      };
    });
    void refreshRooms();
  });

  const handleSocketExpiry = useEffectEvent((payload: SocketMessageExpiredPayload) => {
    setMessagesByRoom((prev) => ({
      ...prev,
      [payload.roomId]: (prev[payload.roomId] ?? []).filter((message) => message.id !== payload.messageId)
    }));
    void refreshRooms();
  });

  const handlePresence = useEffectEvent((payload: SocketPresencePayload) => {
    const nowMs = Date.now();
    for (const userId of payload.onlineUserIds) {
      lastOnlineAtRef.current.set(userId, nowMs);
    }
    setPresenceTick(nowMs);

    setSession((prev) => {
      if (!prev || areIdListsEqual(prev.onlineUserIds, payload.onlineUserIds)) {
        return prev;
      }

      return {
        ...prev,
        onlineUserIds: payload.onlineUserIds
      };
    });
  });

  const handleReconnect = useEffectEvent(() => {
    void refreshRooms();
    const roomId = currentRoomIdRef.current;
    if (roomId) {
      void loadMessages(roomId);
    }
  });

  const handleIncomingCall = useEffectEvent((payload: IncomingCallPayload) => {
    pendingIncomingOfferRef.current = payload;
    setCallError("");
    setSelectedRoomId(payload.roomId);
    setSidebarSection("chats");
    setChatFolder("direct");
    setCallState({
      status: "incoming",
      callId: payload.callId,
      roomId: payload.roomId,
      peer: payload.caller,
      startedAt: null,
      muted: false
    });
  });

  const handleCallAnswer = useEffectEvent(async (payload: CallAnswerPayload) => {
    if (callStateRef.current.callId !== payload.callId || !peerConnectionRef.current) {
      return;
    }

    await peerConnectionRef.current.setRemoteDescription(payload.answer);
    setCallState((prev) =>
      prev.callId === payload.callId
        ? {
            ...prev,
            status: "active",
            startedAt: new Date().toISOString()
          }
        : prev
    );
    setCallError("");
  });

  const handleCallIceCandidate = useEffectEvent(async (payload: CallIceCandidatePayload) => {
    if (callStateRef.current.callId !== payload.callId || !peerConnectionRef.current) {
      return;
    }

    await peerConnectionRef.current.addIceCandidate(
      new RTCIceCandidate({
        candidate: payload.candidate.candidate,
        sdpMid: payload.candidate.sdpMid,
        sdpMLineIndex: payload.candidate.sdpMLineIndex,
        usernameFragment: payload.candidate.usernameFragment ?? undefined
      })
    );
  });

  const handleCallEnded = useEffectEvent((payload: CallEndedPayload) => {
    if (callStateRef.current.callId !== payload.callId) {
      return;
    }

    cleanupCallResources();
    resetCallUi();

    const messageByReason: Record<CallEndedPayload["reason"], string> = {
      hangup: "Звонок завершён.",
      decline: "Собеседник отклонил звонок.",
      timeout: "Собеседник не ответил вовремя.",
      unavailable: "Собеседник стал недоступен.",
      error: "Звонок завершился с ошибкой."
    };
    setCallError(messageByReason[payload.reason]);
  });

  const handleCallBusy = useEffectEvent((payload: CallBusyPayload) => {
    if (callStateRef.current.callId !== payload.callId) {
      return;
    }

    cleanupCallResources();
    resetCallUi();
    setCallError("Пользователь сейчас занят другим звонком.");
  });

  const handlePushRegistration = useEffectEvent(async (token: Token) => {
    registeredPushTokenRef.current = token.value;
    try {
      const status = await api<PushStatusResponse>("/api/push/register", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          token: token.value,
          platform: nativePlatform,
          appVersion: "1.0.0",
          deviceName: `${nativePlatform.toUpperCase()} Cocoon`
        })
      });
      setPushStatus(status);
    } catch (pushError) {
      setError(pushError instanceof Error ? pushError.message : "Не удалось зарегистрировать устройство для уведомлений");
    }
  });

  const handlePushAction = useEffectEvent((notification: ActionPerformed) => {
    const roomId = typeof notification.notification.data?.roomId === "string" ? notification.notification.data.roomId : null;
    if (roomId) {
      setSelectedRoomId(roomId);
      setSidebarSection("chats");
    }
  });

  useEffect(() => {
    if (!currentUserId || !isNativeShell) {
      return;
    }

    let disposed = false;

    const setupPush = async () => {
      try {
        const permission = await PushNotifications.checkPermissions();
        let receive = permission.receive;
        if (receive === "prompt") {
          const requested = await PushNotifications.requestPermissions();
          receive = requested.receive;
        }

        setPushPermissionState(receive);
        if (receive !== "granted") {
          return;
        }

        if (nativePlatform === "android") {
          await PushNotifications.createChannel({
            id: "cocoon-calls",
            name: "Cocoon Calls",
            description: "Входящие звонки и важные сигналы",
            importance: 5,
            visibility: 1,
            sound: "default"
          });
        }

        await PushNotifications.register();
      } catch (pushError) {
        if (!disposed) {
          setError(pushError instanceof Error ? pushError.message : "Не удалось подготовить push-уведомления");
        }
      }
    };

    const attachListeners = async () => {
      await PushNotifications.addListener("registration", (token) => {
        void handlePushRegistration(token);
      });
      await PushNotifications.addListener("registrationError", (error) => {
        setError(error.error ?? "Ошибка регистрации push-уведомлений");
      });
      await PushNotifications.addListener("pushNotificationActionPerformed", (notification) => {
        handlePushAction(notification);
      });
    };

    void attachListeners();
    void setupPush();

    const appStateHandle = CapacitorApp.addListener("appStateChange", ({ isActive }) => {
      if (isActive) {
        void refreshSession();
      }
    });

    return () => {
      disposed = true;
      void PushNotifications.removeAllListeners();
      void appStateHandle.then((handle) => handle.remove());
    };
  }, [currentUserId, handlePushAction, handlePushRegistration]);

  useEffect(() => {
    if (!currentUserId) {
      cleanupCallResources();
      resetCallUi();
      socketRef.current?.disconnect();
      socketRef.current = null;
      return;
    }

    const socket = io("/", {
      withCredentials: true
    });
    socketRef.current = socket;

    const markPresenceOpen = () => {
      if (socket.connected) {
        socket.emit("presence:open");
      }
    };

    socket.on("connect", () => {
      markPresenceOpen();
      handleReconnect();
      const roomId = currentRoomIdRef.current;
      if (roomId) {
        socket.emit("room:join", roomId);
      }
    });
    socket.on("message:receive", handleSocketMessage);
    socket.on("message:expire", handleSocketExpiry);
    socket.on("presence:update", handlePresence);
    socket.on("call:offer", handleIncomingCall);
    socket.on("call:answer", (payload: CallAnswerPayload) => {
      void handleCallAnswer(payload);
    });
    socket.on("call:ice-candidate", (payload: CallIceCandidatePayload) => {
      void handleCallIceCandidate(payload);
    });
    socket.on("call:hangup", handleCallEnded);
    socket.on("call:decline", handleCallEnded);
    socket.on("call:timeout", handleCallEnded);
    socket.on("call:busy", handleCallBusy);
    socket.on("disconnect", (reason: string) => {
      if (reason === "io client disconnect") {
        return;
      }

      if (callStateRef.current.status !== "idle") {
        cleanupCallResources();
        resetCallUi();
        setCallError("Связь с сервером потеряна. Звонок завершён.");
      }
    });

    window.addEventListener("pageshow", markPresenceOpen);
    const markPresenceClosed = () => {
      if (socket.connected) {
        socket.emit("presence:closed");
      }
    };
    const hangupActiveCallBeforeUnload = () => {
      const activeCall = callStateRef.current;
      if (activeCall.callId && activeCall.roomId && socket.connected) {
        socket.emit("call:hangup", {
          callId: activeCall.callId,
          roomId: activeCall.roomId
        });
      }
      cleanupCallResources();
      resetCallUi();
    };
    window.addEventListener("pagehide", markPresenceClosed);
    window.addEventListener("beforeunload", hangupActiveCallBeforeUnload);

    return () => {
      window.removeEventListener("pageshow", markPresenceOpen);
      window.removeEventListener("pagehide", markPresenceClosed);
      window.removeEventListener("beforeunload", hangupActiveCallBeforeUnload);
      hangupActiveCallBeforeUnload();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [
    currentUserId,
    handleCallAnswer,
    handleCallBusy,
    handleCallEnded,
    handleCallIceCandidate,
    handleIncomingCall,
    handlePresence,
    handleReconnect,
    handleSocketExpiry,
    handleSocketMessage
  ]);

  useEffect(() => {
    if (selectedRoomId && socketRef.current?.connected) {
      socketRef.current.emit("room:join", selectedRoomId);
    }
  }, [selectedRoomId]);

  useEffect(() => {
    return () => {
      cleanupCallResources();
    };
  }, []);

  async function beginCall(room: RoomSummary, peer: UserView) {
    if (callStateRef.current.status !== "idle") {
      setCallError("Сначала завершите текущий звонок.");
      return;
    }

    const callAvailabilityError = getCallAvailabilityError();
    if (callAvailabilityError) {
      setCallError(callAvailabilityError);
      return;
    }

    setCallError("");
    const callId = crypto.randomUUID();

    try {
      const stream = await ensureLocalAudio();
      const peerConnection = buildPeerConnection(callId, room.id);
      for (const track of stream.getTracks()) {
        peerConnection.addTrack(track, stream);
      }

      const offer = await peerConnection.createOffer();
      await peerConnection.setLocalDescription(offer);

      setCallState({
        status: "outgoing",
        callId,
        roomId: room.id,
        peer,
        startedAt: null,
        muted: false
      });

      const response = await emitSocketAck("call:offer", {
        callId,
        roomId: room.id,
        calleeUserId: peer.id,
        offer: {
          type: "offer",
          sdp: offer.sdp ?? ""
        }
      } satisfies CallOfferPayload);

      if (!response.ok) {
        throw new Error(response.error || "Не удалось начать звонок");
      }
    } catch (callStartError) {
      cleanupCallResources();
      resetCallUi();
      setCallError(
        callStartError instanceof Error
          ? callStartError.message
          : "Не удалось получить доступ к микрофону или начать звонок"
      );
    }
  }

  async function startCall() {
    if (!currentRoom?.isDirect || !currentDirectPeer) {
      setCallError("Звонок доступен только в личном чате с контактом.");
      return;
    }

    await beginCall(currentRoom, currentDirectPeer);
  }

  async function acceptIncomingCall() {
    const pendingOffer = pendingIncomingOfferRef.current;
    if (!pendingOffer) {
      return;
    }

    const callAvailabilityError = getCallAvailabilityError();
    if (callAvailabilityError) {
      setCallError(callAvailabilityError);
      return;
    }

    setCallError("");

    try {
      const stream = await ensureLocalAudio();
      const peerConnection = buildPeerConnection(pendingOffer.callId, pendingOffer.roomId);
      for (const track of stream.getTracks()) {
        peerConnection.addTrack(track, stream);
      }

      await peerConnection.setRemoteDescription(pendingOffer.offer);
      const answer = await peerConnection.createAnswer();
      await peerConnection.setLocalDescription(answer);

      const response = await emitSocketAck("call:answer", {
        callId: pendingOffer.callId,
        roomId: pendingOffer.roomId,
        answer: {
          type: "answer",
          sdp: answer.sdp ?? ""
        }
      } satisfies CallAnswerPayload);

      if (!response.ok) {
        throw new Error(response.error || "Не удалось принять звонок");
      }

      setCallState({
        status: "active",
        callId: pendingOffer.callId,
        roomId: pendingOffer.roomId,
        peer: pendingOffer.caller,
        startedAt: new Date().toISOString(),
        muted: false
      });
      pendingIncomingOfferRef.current = null;
    } catch (acceptError) {
      cleanupCallResources();
      resetCallUi();
      setCallError(
        acceptError instanceof Error
          ? acceptError.message
          : "Браузер не разрешил доступ к микрофону"
      );
    }
  }

  async function declineIncomingCall() {
    if (!callState.callId || !callState.roomId) {
      return;
    }

    await emitSocketAck("call:decline", {
      callId: callState.callId,
      roomId: callState.roomId
    });
    cleanupCallResources();
    resetCallUi();
    setCallError("Вызов отклонён.");
  }

  async function endCall() {
    if (!callState.callId || !callState.roomId) {
      cleanupCallResources();
      resetCallUi();
      return;
    }

    await emitSocketAck("call:hangup", {
      callId: callState.callId,
      roomId: callState.roomId
    });
    cleanupCallResources();
    resetCallUi();
  }

  function toggleMute() {
    const nextMuted = !callStateRef.current.muted;
    for (const track of localStreamRef.current?.getAudioTracks() ?? []) {
      track.enabled = !nextMuted;
    }

    setCallState((prev) => ({
      ...prev,
      muted: nextMuted
    }));
  }

  function toggleSpeakerMode() {
    setCallSpeakerEnabled((current) => !current);
  }

  async function submitBootstrap(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBootstrapSubmitting(true);
    setError("");

    try {
      await api("/api/bootstrap", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          name: spaceName,
          messageTtlHours: ttlHours
        })
      });
      setInfo("Пространство создано. Теперь зарегистрируйте первый аккаунт и поделитесь ключами комнат.");
      setMode("auth");
      setAuthTab("register");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Не удалось создать пространство");
    } finally {
      setBootstrapSubmitting(false);
    }
  }

  async function submitAuth(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthSubmitting(true);
    setError("");
    setInfo("");

    try {
      const endpoint = authTab === "login" ? "/api/auth/login" : "/api/auth/register";
      const payload = { nickname, password };

      const auth = await api<AuthResponse>(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify(payload)
      });

      setSession(auth);
      setMode("chat");
      setNickname("");
      setPassword("");
      setSidebarSection("chats");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Не удалось выполнить вход");
    } finally {
      setAuthSubmitting(false);
    }
  }

  async function lookupFriendById(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!friendIdQuery.trim()) {
      return;
    }

    setLookupSubmitting(true);
    setError("");
    try {
      const lookup = await api<FriendLookupResponse>(
        `/api/users/by-public-id/${encodeURIComponent(friendIdQuery.trim().toUpperCase())}`
      );
      setFriendLookup(lookup);
      if (!lookup.user) {
        setInfo("Пользователь с таким friend ID не найден.");
      } else {
        setInfo("");
      }
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Не удалось найти пользователя");
    } finally {
      setLookupSubmitting(false);
    }
  }

  async function sendFriendRequest() {
    if (!friendLookup?.user) {
      return;
    }

    setFriendRequestSubmitting(true);
    setError("");
    try {
      const auth = await api<AuthResponse>("/api/friend-requests", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          publicId: friendLookup.user.publicId
        })
      });

      setSession(auth);
      setFriendLookup(null);
      setFriendIdQuery("");
      setInfo("Запрос в друзья отправлен.");
      setSidebarSection("requests");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Не удалось отправить запрос");
    } finally {
      setFriendRequestSubmitting(false);
    }
  }

  async function respondToFriendRequest(requestId: string, action: "accept" | "decline") {
    setFriendDecisionId(requestId);
    setError("");
    try {
      const auth = await api<AuthResponse>(`/api/friend-requests/${requestId}/${action}`, {
        method: "POST"
      });

      setSession(auth);
      setInfo(action === "accept" ? "Запрос в друзья принят." : "Запрос отклонён.");
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Не удалось обработать запрос");
    } finally {
      setFriendDecisionId((current) => (current === requestId ? null : current));
    }
  }

  async function createRoom(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) {
      return;
    }

    setRoomCreating(true);
    setError("");
    try {
      const room = await api<RoomSummary>("/api/rooms", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          title: roomTitle
        })
      });

      setRoomTitle("");
      setRooms((prev) => [room, ...prev.filter((entry) => entry.id !== room.id)]);
      setMessagesByRoom((prev) => ({
        ...prev,
        [room.id]: prev[room.id] ?? []
      }));
      setSelectedRoomId(room.id);
      setSidebarSection("chats");
      setChatFolder("group");
      setInfo(`Комната создана. Ключ входа: ${room.joinKey ?? "—"}`);
      await refreshRooms();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Не удалось создать группу");
    } finally {
      setRoomCreating(false);
    }
  }

  async function joinRoom(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!roomJoinKey.trim()) {
      return;
    }

    setRoomJoining(true);
    setError("");
    try {
      const room = await api<RoomSummary>("/api/rooms/join", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          joinKey: roomJoinKey.trim().toUpperCase()
        } satisfies RoomJoinRequest)
      });

      setRooms((prev) => [room, ...prev.filter((entry) => entry.id !== room.id)]);
      setSelectedRoomId(room.id);
      setRoomJoinKey("");
      setSidebarSection("chats");
      setChatFolder("group");
      setInfo(`Вы вошли в комнату ${room.title}.`);
      await refreshRooms();
    } catch (joinError) {
      setError(joinError instanceof Error ? joinError.message : "Не удалось войти в комнату");
    } finally {
      setRoomJoining(false);
    }
  }

  async function openDirectChat(userId: string): Promise<RoomSummary | null> {
    const existing = directRoomsByUserId.get(userId);
    if (existing) {
      setSelectedRoomId(existing.id);
      setSidebarSection("chats");
      setChatFolder("direct");
      return existing;
    }

    setOpeningDirectChatUserId(userId);
    setError("");
    try {
      const room = await api<RoomSummary>("/api/direct-rooms", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ userId })
      });

      setRooms((prev) => [room, ...prev.filter((entry) => entry.id !== room.id)]);
      setMessagesByRoom((prev) => ({
        ...prev,
        [room.id]: prev[room.id] ?? []
      }));
      setSelectedRoomId(room.id);
      setSidebarSection("chats");
      setChatFolder("direct");
      setInfo("Личный чат открыт.");
      if (!(room.id in messagesByRoom)) {
        void loadMessages(room.id);
      }
      void refreshRooms();
      return room;
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Не удалось открыть личный чат");
      return null;
    } finally {
      setOpeningDirectChatUserId((current) => (current === userId ? null : current));
    }
  }

  async function startCallWithContact(user: UserView) {
    const directRoom = directRoomsByUserId.get(user.id) ?? (await openDirectChat(user.id));
    if (!directRoom) {
      return;
    }

    setSelectedRoomId(directRoom.id);
    setSidebarSection("calls");
    await beginCall(directRoom, user);
  }

  async function sendMessage(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedRoomId) {
      return;
    }

    if (recordingMode !== "idle") {
      setError("Сначала завершите запись голосового или кружка.");
      return;
    }

    if (currentRoom && !currentRoom.canSendMessages) {
      setError("У вас роль читателя: писать в эту комнату нельзя.");
      return;
    }

    if (!messageText.trim() && !selectedFile) {
      return;
    }

    setMessageSubmitting(true);
    setAttachmentMenuOpen(false);
    setEmojiMenuOpen(false);
    setError("");
    try {
      const formData = new FormData();
      formData.set("text", messageText);
      if (selectedFile) {
        formData.set("file", selectedFile);
      }

      const message = await api<MessageView>(`/api/rooms/${selectedRoomId}/messages`, {
        method: "POST",
        body: formData
      });

      setMessagesByRoom((prev) => ({
        ...prev,
        [selectedRoomId]: [...(prev[selectedRoomId] ?? []).filter((entry) => entry.id !== message.id), message]
      }));
      setMessageText("");
      setSelectedFile(null);
      for (const input of [photoInputRef.current, cameraInputRef.current, fileInputRef.current]) {
        if (input) {
          input.value = "";
        }
      }
      void refreshRooms();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Не удалось отправить сообщение");
    } finally {
      setMessageSubmitting(false);
    }
  }

  function handleComposerKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (!settingsValues.enterToSend || event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) {
      return;
    }

    event.preventDefault();
    event.currentTarget.closest("form")?.requestSubmit();
  }

  function selectComposerFile(file: File | undefined) {
    if (!file) {
      return;
    }

    setSelectedFile(file);
    setAttachmentMenuOpen(false);
    setInfo(`Файл выбран: ${file.name}`);
  }

  function stopRecordingStream() {
    for (const track of recordingStreamRef.current?.getTracks() ?? []) {
      track.stop();
    }
    recordingStreamRef.current = null;
  }

  async function beginComposerRecording(mode: Exclude<ComposerRecordingMode, "idle">) {
    if (!currentRoom?.canSendMessages) {
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Ваш браузер не поддерживает запись медиа. Попробуйте Chrome, Edge или Safari последней версии.");
      return;
    }

    setAttachmentMenuOpen(false);
    setEmojiMenuOpen(false);
    setError("");
    setInfo("");
    setSelectedFile(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia(
        mode === "voice"
          ? { audio: true }
          : {
              audio: true,
              video: {
                facingMode: "user",
                width: { ideal: 480 },
                height: { ideal: 480 }
              }
            }
      );

      const mimeType = pickSupportedRecorderMimeType(getRecordingMimeCandidates(mode)) ?? undefined;
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      const chunks: BlobPart[] = [];

      recordingStreamRef.current = stream;
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (recorderEvent) => {
        if (recorderEvent.data.size > 0) {
          chunks.push(recorderEvent.data);
        }
      };

      recorder.onerror = () => {
        stopRecordingStream();
        mediaRecorderRef.current = null;
        setRecordingMode("idle");
        setRecordingStartedAt(null);
        setError(mode === "voice" ? "Не удалось записать голосовое сообщение." : "Не удалось записать кружок.");
      };

      recorder.onstop = () => {
        const resolvedMimeType = recorder.mimeType || mimeType || (mode === "voice" ? "audio/webm" : "video/webm");
        const extension = getRecordedFileExtension(resolvedMimeType, "webm");
        const blob = new Blob(chunks, { type: resolvedMimeType });

        stopRecordingStream();
        mediaRecorderRef.current = null;

        if (blob.size === 0) {
          setError(mode === "voice" ? "Голосовое получилось пустым, попробуйте ещё раз." : "Кружок получился пустым, попробуйте ещё раз.");
          return;
        }

        const filename = `${mode === "voice" ? "voice-note" : "video-note"}-${Date.now()}.${extension}`;
        const file = new File([blob], filename, {
          type: resolvedMimeType,
          lastModified: Date.now()
        });

        setSelectedFile(file);
        setInfo(mode === "voice" ? "Голосовое сообщение готово к отправке." : "Кружок готов к отправке.");
      };

      recorder.start(250);
      setRecordingMode(mode);
      setRecordingStartedAt(Date.now());
      setRecordingTick(Date.now());
      setInfo(mode === "voice" ? "Идёт запись голосового…" : "Идёт запись кружка…");
    } catch (recordingError) {
      stopRecordingStream();
      mediaRecorderRef.current = null;
      setRecordingMode("idle");
      setRecordingStartedAt(null);
      setError(
        recordingError instanceof Error && recordingError.name === "NotAllowedError"
          ? "Браузер не дал доступ к микрофону или камере."
          : mode === "voice"
            ? "Не удалось начать запись голосового."
            : "Не удалось начать запись кружка."
      );
    }
  }

  function stopComposerRecording() {
    const activeRecorder = mediaRecorderRef.current;
    if (!activeRecorder) {
      setRecordingMode("idle");
      setRecordingStartedAt(null);
      stopRecordingStream();
      return;
    }

    setRecordingMode("idle");
    setRecordingStartedAt(null);
    setRecordingTick(Date.now());
    setInfo("Сохраняем запись…");

    if (activeRecorder.state !== "inactive") {
      activeRecorder.stop();
      return;
    }

    stopRecordingStream();
    mediaRecorderRef.current = null;
  }

  function appendToMessage(value: string) {
    setMessageText((current) => (current ? `${current}${value}` : value.trimStart()));
  }

  function insertChecklist() {
    appendToMessage("\n- [ ] ");
    setAttachmentMenuOpen(false);
  }

  async function insertLocation() {
    setAttachmentMenuOpen(false);
    if (!navigator.geolocation) {
      setError("Браузер не поддерживает отправку местоположения.");
      return;
    }

    setInfo("Определяем местоположение...");
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const { latitude, longitude } = position.coords;
        appendToMessage(`\nМестоположение: https://maps.google.com/?q=${latitude.toFixed(6)},${longitude.toFixed(6)}`);
        setInfo("Местоположение добавлено в сообщение.");
      },
      () => {
        setError("Не удалось получить местоположение. Проверьте разрешение браузера.");
      },
      {
        enableHighAccuracy: true,
        timeout: 8_000
      }
    );
  }

  function removeSelectedFile() {
    setSelectedFile(null);
    for (const input of [photoInputRef.current, cameraInputRef.current, fileInputRef.current]) {
      if (input) {
        input.value = "";
      }
    }
  }

  function toggleSetting(key: SettingsValueKey) {
    setSettingsValues((current) => ({
      ...current,
      [key]: !current[key]
    }));
  }

  function applyThemePreset(themePreset: ThemePresetId) {
    setSettingsValues((current) => ({
      ...current,
      themePreset
    }));
    setInfo(`Тема переключена: ${themePresets.find((preset) => preset.id === themePreset)?.label ?? themePreset}`);
  }

  function renderSettingsToggle(label: string, key: SettingsValueKey, note?: string) {
    return (
      <div className="settings-detail-row" key={key}>
        <span>{label}</span>
        <Switch
          checked={settingsValues[key]}
          onChange={() => toggleSetting(key)}
          slotProps={{ input: { "aria-label": label } }}
        />
        {note ? <small>{note}</small> : null}
      </div>
    );
  }

  function renderSettingsValue(label: string, value: string, key: string, icon?: React.ReactNode) {
    return (
      <button className="settings-detail-row clickable" key={key} type="button">
        {icon ? <span className="settings-detail-icon">{icon}</span> : null}
        <span>{label}</span>
        <strong>{value}</strong>
        <ArrowForwardIosRoundedIcon className="setting-chevron" fontSize="inherit" />
      </button>
    );
  }

  async function copyFriendId() {
    if (!session?.user.publicId) {
      return;
    }

    try {
      await navigator.clipboard.writeText(session.user.publicId);
      setInfo("Friend ID скопирован.");
    } catch {
      setError("Не удалось скопировать friend ID");
    }
  }

  async function copyCurrentRoomKey() {
    if (!currentRoom?.joinKey) {
      return;
    }

    try {
      await navigator.clipboard.writeText(currentRoom.joinKey);
      setInfo("Ключ комнаты скопирован.");
    } catch {
      setError("Не удалось скопировать ключ комнаты");
    }
  }

  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!session) {
      return;
    }

    setProfileSubmitting(true);
    setError("");
    try {
      const auth = await api<AuthResponse>("/api/me/profile", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          nickname: profileNickname,
          about: profileAbout
        } satisfies ProfileUpdateRequest)
      });

      setSession(auth);
      setEditingProfile(false);
      setInfo("Профиль обновлён.");
      await refreshRooms();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Не удалось обновить профиль");
    } finally {
      setProfileSubmitting(false);
    }
  }

  async function changeRoomMemberRole(roomId: string, userId: string, role: RoomMemberRole) {
    setMemberActionKey(`role:${roomId}:${userId}`);
    setError("");
    try {
      const room = await api<RoomSummary>(`/api/rooms/${roomId}/members/${userId}/role`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          role
        } satisfies RoomMemberRoleUpdateRequest)
      });

      setRooms((prev) => prev.map((entry) => (entry.id === room.id ? room : entry)));
      setInfo(`Роль обновлена: ${formatRoleLabel(role)}.`);
      await refreshRooms();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Не удалось обновить роль");
    } finally {
      setMemberActionKey((current) => (current === `role:${roomId}:${userId}` ? null : current));
    }
  }

  async function removeRoomMember(roomId: string, userId: string, nicknameToRemove: string) {
    setMemberActionKey(`remove:${roomId}:${userId}`);
    setError("");
    try {
      await api<{ ok: true }>(`/api/rooms/${roomId}/members/${userId}`, {
        method: "DELETE"
      });

      setInfo(`${nicknameToRemove} удалён(а) из комнаты.`);
      await refreshRooms();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Не удалось удалить участника");
    } finally {
      setMemberActionKey((current) => (current === `remove:${roomId}:${userId}` ? null : current));
    }
  }

  async function logout() {
    if (registeredPushTokenRef.current) {
      try {
        const token = registeredPushTokenRef.current;
        registeredPushTokenRef.current = null;
        await api("/api/push/unregister", {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ token })
        });
      } catch {
        // ignore unregister failures during local logout
      }
    }

    await endCall();
    await api("/api/auth/logout", { method: "POST" });
    cleanupCallResources();
    resetCallUi();
    setSession(null);
    setRooms([]);
    setMessagesByRoom({});
    setFriendLookup(null);
    setRoomJoinKey("");
    setMode("auth");
    setInfo("Вы вышли из пространства.");
  }

  const roomParticipants = useMemo(() => {
    if (!currentRoom) {
      return [];
    }

    return currentRoom.members;
  }, [currentRoom]);

  const callStatusText =
    callState.status === "outgoing"
      ? "Звоним…"
      : callState.status === "incoming"
        ? "Входящий звонок"
        : callState.status === "active"
          ? callState.startedAt
          ? `Разговор ${formatCallDuration(callState.startedAt, callTick)}`
          : "Соединяем аудио…"
          : "";

  const callEntries = useMemo(() => {
    return filteredContacts
      .map((user) => {
        const directRoom = directRoomsByUserId.get(user.id) ?? null;
        const isOnline = onlineUserIdSet.has(user.id);
        const isActive = callState.status !== "idle" && callState.peer?.id === user.id;
        const lastActivity = directRoom?.lastMessage?.createdAt
          ? new Date(directRoom.lastMessage.createdAt).getTime()
          : 0;

        let subtitle = isOnline ? "Готов к разговору" : "Контакт доступен по Friend ID";
        if (directRoom?.lastMessage) {
          subtitle = `Последний чат ${formatMessageTime(directRoom.lastMessage.createdAt)}`;
        }
        if (isActive) {
          subtitle = callStatusText;
        }

        return {
          user,
          directRoom,
          isActive,
          isOnline,
          subtitle,
          lastActivity
        };
      })
      .sort((left, right) => {
        if (left.isActive !== right.isActive) {
          return left.isActive ? -1 : 1;
        }
        if (left.isOnline !== right.isOnline) {
          return left.isOnline ? -1 : 1;
        }
        return right.lastActivity - left.lastActivity;
      });
  }, [
    callState.peer?.id,
    callState.status,
    callStatusText,
    directRoomsByUserId,
    filteredContacts,
    onlineUserIdSet
  ]);

  const brandStats = useMemo(
    () => [
      { label: "Контакты", value: contactUsers.length, icon: ContactsRoundedIcon },
      { label: "Группы", value: groupRooms.length, icon: GroupRoundedIcon },
      { label: "Личные", value: directRooms.length, icon: PersonRoundedIcon }
    ],
    [contactUsers.length, directRooms.length, groupRooms.length]
  );

  const activeSettingsSection = settingsSections.find((item) => item.id === settingsPane) ?? settingsSections[0];
  const activeThemePreset = themePresets.find((preset) => preset.id === settingsValues.themePreset) ?? themePresets[0];
  const pushStatusLabel =
    pushPermissionState === "granted"
      ? pushStatus.registrations.length > 0
        ? `Устройств: ${pushStatus.registrations.length}`
        : "Разрешение выдано"
      : pushPermissionState === "denied"
        ? "Разрешение отключено"
        : isNativeShell
          ? "Ожидает разрешение"
          : "Только в мобильном приложении";

  function renderSettingsGroup(title: string, children: React.ReactNode, note?: string) {
    return (
      <section className="settings-detail-group">
        <p className="settings-detail-label">{title}</p>
        <div className="settings-detail-card">{children}</div>
        {note ? <p className="settings-detail-note">{note}</p> : null}
      </section>
    );
  }

  function renderSettingsDetail() {
    if (settingsPane === "general") {
      return (
        <div className="settings-detail-body">
          {renderSettingsGroup(
            "Энергосбережение",
            renderSettingsValue("Режим энергосбережения", settingsValues.powerSaving ? "Включён" : "Отключён", "power")
          )}
          {renderSettingsGroup(
            "Грамматика и орфография",
            <>
              {renderSettingsToggle("Проверять орфографию при наборе", "spelling")}
              {renderSettingsToggle("Проверять грамматику и орфографию", "grammar")}
              {renderSettingsToggle("Автоматически исправлять ошибки", "autocorrect")}
            </>
          )}
          {renderSettingsGroup(
            "Эмодзи",
            <>
              {renderSettingsToggle("Боковая панель", "emojiSidebar")}
              {renderSettingsToggle("Автозамена эмодзи", "emojiReplace")}
              {renderSettingsToggle("Крупные эмодзи", "largeEmoji")}
            </>
          )}
          {renderSettingsGroup(
            "Интерфейс",
            <>
              {renderSettingsToggle("Вкладка «Звонки»", "callsTab")}
              {renderSettingsToggle("Кнопка в строке меню", "menuButton")}
              {renderSettingsToggle(
                "Предпросмотр чатов",
                "chatPreview",
                "Предпросмотр не отмечает сообщения как прочитанные."
              )}
            </>
          )}
          {renderSettingsGroup("Быстрый доступ", renderSettingsValue("Сочетания клавиш", "⌘ + ?", "shortcuts"))}
          {renderSettingsGroup(
            "Продвинутые настройки",
            <>
              {renderSettingsToggle("Копировать текст с форматированием", "copyFormatting")}
              {renderSettingsToggle("Отправлять фото в высоком качестве", "highQualityPhoto")}
            </>
          )}
          {renderSettingsGroup(
            "Отправка сообщений",
            renderSettingsToggle("По клавише Enter", "enterToSend", "Если выключить, Enter будет переносить строку.")
          )}
        </div>
      );
    }

    if (settingsPane === "privacy") {
      return (
        <div className="settings-detail-body">
          {renderSettingsGroup(
            "Базовая защита",
            <>
              {renderSettingsToggle(
                "Дополнительный пароль пространства",
                "cloudPassword",
                "Ещё один уровень защиты поверх обычного входа по псевдониму."
              )}
              {renderSettingsToggle(
                "Код-пароль на устройстве",
                "passcode",
                "Подготовлено под мобильную оболочку и локальную защиту приложения."
              )}
              {renderSettingsToggle(
                "Автоудалять новые сообщения",
                "autoDeleteMessages",
                "Включает приватный режим с опорой на TTL комнаты и серверную очистку."
              )}
              {renderSettingsToggle(
                "Подсказки контактов в поиске",
                "searchSuggestions",
                "Если выключить, сверху в поиске не будут показываться частые собеседники."
              )}
            </>,
            "Это пользовательские настройки приватности интерфейса и доступа на текущем устройстве."
          )}
          {renderSettingsGroup(
            "Как устроена приватность в Cocoon",
            cocoonPrivacyRules.map(([label, value]) => renderSettingsValue(label, value, label)),
            "В Cocoon нет телефона, email, публичного каталога людей и открытого входа в комнаты без ключа."
          )}
          {renderSettingsGroup(
            "Защищённые звонки",
            callPrivacyRows.map(([label, value]) => renderSettingsValue(label, value, label)),
            "Медиа шифруется через WebRTC, не хранится в истории, а сетевые и системные следы полностью не устраняются."
          )}
          {renderSettingsGroup(
            "Сессии и устройство",
            <>
              {cocoonSessionPrivacyRows.map(([label, value]) => renderSettingsValue(label, value, label))}
              {renderSettingsValue("Push-статус", pushStatusLabel, "privacy-push-status")}
            </>,
            "Если позже подключим системные звонки, этот же раздел останется точкой контроля для мобильной приватности."
          )}
          {renderSettingsGroup(
            "Удалить мой аккаунт",
            renderSettingsValue("Если я не захожу", "18 месяцев", "inactive-delete"),
            "Аккаунт будет удалён вместе с сообщениями и контактами, если не входить дольше выбранного срока."
          )}
          {renderSettingsGroup(
            "Честное ограничение",
            renderSettingsValue("Абсолютная анонимность", "Не обещается", "privacy-limit"),
            "Приложение уменьшает следы внутри продукта, но не может убрать IP, следы устройства и внешнюю запись экрана."
          )}
        </div>
      );
    }

    if (settingsPane === "sessions") {
      return (
        <div className="settings-detail-body">
          {renderSettingsGroup(
            "Мобильные уведомления",
            <>
              {renderSettingsValue("Push-статус", pushStatusLabel, "push-status")}
              {renderSettingsValue("Платформа", isNativeShell ? nativePlatform.toUpperCase() : "WEB", "push-platform")}
            </>,
            "Этот раздел показывает, подключено ли текущее устройство к будущим входящим звонкам и push-сигналам."
          )}
          {pushStatus.registrations.length > 0
            ? renderSettingsGroup(
                "Зарегистрированные устройства",
                pushStatus.registrations.map((registration) =>
                  renderSettingsValue(
                    registration.deviceName ?? registration.platform.toUpperCase(),
                    `${registration.tokenPreview} • ${new Date(registration.registeredAt).toLocaleString("ru-RU")}`,
                    `${registration.platform}-${registration.tokenPreview}`
                  )
                )
              )
            : null}
        </div>
      );
    }

    if (settingsPane === "theme") {
      return (
        <div className="settings-detail-body">
          {renderSettingsGroup(
            "Коллекция Cocoon",
            <div className="theme-preset-grid">
              {themePresets.map((preset) => (
                <button
                  className={preset.id === settingsValues.themePreset ? "theme-preset-card active" : "theme-preset-card"}
                  key={preset.id}
                  onClick={() => applyThemePreset(preset.id)}
                  type="button"
                >
                  <span className={`theme-preset-preview ${preset.previewClassName}`} />
                  <strong>{preset.label}</strong>
                  <small>{preset.mood}</small>
                </button>
              ))}
            </div>,
            "Выбор темы меняет фон, панели, список чатов, карточки сообщений и общую атмосферу интерфейса."
          )}
          {renderSettingsGroup(
            "Текущая тема",
            renderSettingsValue("Активный стиль", activeThemePreset.label, "theme-active"),
            activeThemePreset.mood
          )}
        </div>
      );
    }

    return (
      <div className="settings-detail-body">
        {renderSettingsGroup(
          activeSettingsSection.label,
          <>
            {renderSettingsValue("Состояние", activeSettingsSection.value, "state")}
            {renderSettingsValue("Раздел", "Подготовлен", "ready")}
          </>,
          "Этот раздел уже добавлен в меню. Детальные параметры можно расширить следующим шагом."
        )}
      </div>
    );
  }

  if (mode === "loading") {
    return <div className="screen-shell">Загружаем семейное пространство…</div>;
  }

  if (mode === "bootstrap") {
    return (
      <div className="screen-shell">
        <section className="card hero-card">
          <div className="hero-brand-lockup">
            <BrandMark size={58} />
            <div>
              <p className="eyebrow">{BRAND_NAME}</p>
              <h1>Создайте приватное пространство для близких</h1>
            </div>
          </div>
          <p className="lead">{BRAND_TAGLINE}. Аккаунты создаются без общего кода, а доступ в комнаты выдаётся отдельными ключами.</p>
          <form className="form-stack" onSubmit={submitBootstrap}>
            <TextField
              fullWidth
              label="Название пространства"
              onChange={(event) => setSpaceName(event.target.value)}
              value={spaceName}
              variant="filled"
            />
            <TextField
              fullWidth
              label="Через сколько часов удалять сообщения"
              onChange={(event) => setTtlHours(Number(event.target.value))}
              select
              SelectProps={{ native: true }}
              value={ttlHours}
              variant="filled"
            >
              <option value={12}>12 часов</option>
              <option value={24}>24 часа</option>
              <option value={72}>3 дня</option>
              <option value={168}>7 дней</option>
            </TextField>
            <Button disabled={bootstrapSubmitting} size="lg" type="submit" variant="premium">
              {bootstrapSubmitting ? "Создаём…" : "Создать пространство"}
            </Button>
          </form>
          {error ? <p className="error-text">{error}</p> : null}
        </section>
      </div>
    );
  }

  if (mode === "auth") {
    return (
      <div className="screen-shell">
        <section className="card hero-card">
          <div className="hero-brand-lockup">
            <BrandMark size={58} />
            <div>
              <p className="eyebrow">{BRAND_NAME}</p>
              <h1>Вход по псевдониму и паролю</h1>
            </div>
          </div>
          <p className="lead">{BRAND_TAGLINE}. Без телефона, email и лишнего цифрового шума.</p>
          <div className="tab-strip">
            <Button
              className={authTab === "register" ? "active" : ""}
              onClick={() => setAuthTab("register")}
              type="button"
              variant="ghost"
            >
              Регистрация
            </Button>
            <Button
              className={authTab === "login" ? "active" : ""}
              onClick={() => setAuthTab("login")}
              type="button"
              variant="ghost"
            >
              Вход
            </Button>
          </div>
          <form className="form-stack" onSubmit={submitAuth}>
            <TextField
              fullWidth
              label="Псевдоним"
              onChange={(event) => setNickname(event.target.value)}
              value={nickname}
              variant="filled"
            />
            <TextField
              fullWidth
              label="Пароль"
              onChange={(event) => setPassword(event.target.value)}
              type="password"
              value={password}
              variant="filled"
            />
            <Button disabled={authSubmitting} size="lg" type="submit" variant="premium">
              {authSubmitting ? "Проверяем…" : authTab === "register" ? "Создать псевдоним" : "Войти"}
            </Button>
          </form>
          {info ? <p className="info-text">{info}</p> : null}
          {error ? <p className="error-text">{error}</p> : null}
        </section>
      </div>
    );
  }

  return (
    <div
      className="app-shell messenger-shell telegram-shell"
      data-mobile-view={sidebarSection === "settings" || currentRoom ? "detail" : "list"}
      data-section={sidebarSection}
    >
      <aside className="sidebar messenger-sidebar telegram-sidebar">
        <div className="sidebar-rail">
          <Avatar className="rail-avatar">{getAvatarLabel(session?.user.nickname ?? "F")}</Avatar>
          <nav className="rail-nav">
            {[
              ["chats", "Чаты", ChatRoundedIcon],
              ["contacts", "Контакты", ContactsRoundedIcon],
              ["requests", "Новые", NotificationsActiveRoundedIcon],
              ["rooms", "Комнаты", FolderRoundedIcon],
              ["calls", "Звонки", CallRoundedIcon],
              ["settings", "Настройки", SettingsRoundedIcon]
            ].map(([id, label, Icon]) => (
              <button
                className={sidebarSection === id ? "rail-button active" : "rail-button"}
                data-section={id}
                key={id}
                onClick={() => setSidebarSection(id as SidebarSection)}
                type="button"
              >
                <span className="rail-button-mark">
                  <Icon fontSize="inherit" />
                </span>
                <span>{label}</span>
                {id === "requests" && incomingRequests.length > 0 ? (
                  <span className="rail-badge">{incomingRequests.length}</span>
                ) : null}
              </button>
            ))}
          </nav>
          <Button className="rail-logout" onClick={logout} size="sm" type="button" variant="secondary">
            <LogoutRoundedIcon fontSize="small" />
            Выйти
          </Button>
        </div>

        <div className="sidebar-column">
          <header className="mobile-chat-topbar">
            <div className="mobile-title-stack">
              <strong>Чаты</strong>
            </div>
            <div className="mobile-top-actions">
              <button
                onClick={() => {
                  setSidebarSection("contacts");
                }}
                type="button"
              >
                +
              </button>
              <button
                onClick={() => {
                  setSidebarSection("rooms");
                }}
                type="button"
              >
                ↗
              </button>
            </div>
          </header>

          <header className="sidebar-topbar">
            <div className="sidebar-profile">
              <Avatar className="sidebar-profile-avatar">{getAvatarLabel(session?.user.nickname ?? "F")}</Avatar>
              <div className="sidebar-profile-copy">
                <strong>{session?.user.nickname}</strong>
                <span>{session?.user.publicId}</span>
              </div>
            </div>
            <Tooltip title="Скопировать Friend ID">
              <IconButton className="toolbar-icon-button" onClick={copyFriendId} size="small">
                <AlternateEmailRoundedIcon fontSize="small" />
              </IconButton>
            </Tooltip>
          </header>

          <Paper className="brand-hero-card app-animate-rise" elevation={0}>
            <div className="brand-hero-head">
              <div className="brand-hero-logo">
                <BrandMark size={54} />
              </div>
              <div className="brand-hero-copy">
                <p className="eyebrow">{BRAND_NAME}</p>
                <h2>{BRAND_TAGLINE}</h2>
                <p>{BRAND_DESCRIPTION}</p>
              </div>
            </div>
            <div className="brand-chip-row">
              {brandStats.map((item) => {
                const Icon = item.icon;
                return (
                  <Chip
                    className="brand-stat-chip"
                    icon={<Icon fontSize="small" />}
                    key={item.label}
                    label={`${item.label} · ${item.value}`}
                    size="small"
                  />
                );
              })}
            </div>
          </Paper>

          <section className="sidebar-searchbar">
            <TextField
              fullWidth
              placeholder="Поиск по людям, комнатам и сообщениям"
              slotProps={{
                input: {
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchRoundedIcon fontSize="small" />
                    </InputAdornment>
                  )
                }
              }}
              value={chatSearch}
              onChange={(event) => setChatSearch(event.target.value)}
              variant="filled"
            />
          </section>

          <div className="mobile-chat-segments">
            <button
              className={sidebarSection === "chats" && chatFolder === "all" ? "active" : ""}
              onClick={() => {
                setSidebarSection("chats");
                setChatFolder("all");
              }}
              type="button"
            >
              Все
            </button>
            <button
              className={sidebarSection === "contacts" ? "active" : ""}
              onClick={() => setSidebarSection("contacts")}
              type="button"
            >
              Контакты
            </button>
            <button
              className={sidebarSection === "requests" ? "active" : ""}
              onClick={() => setSidebarSection("requests")}
              type="button"
            >
              Новые
              {incomingRequests.length > 0 ? <span>{incomingRequests.length}</span> : null}
            </button>
          </div>

          {sidebarSection === "chats" ? (
            <section className="sidebar-panel">
              <div className="sidebar-panel-head">
                <div>
                  <p className="eyebrow">Диалоги</p>
                  <h3>Чаты</h3>
                </div>
                <span>{filteredChatRooms.length}</span>
              </div>

              <div className="folder-strip telegram-folders">
                <Button
                  className={chatFolder === "all" ? "folder-pill active" : "folder-pill"}
                  onClick={() => setChatFolder("all")}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Все
                </Button>
                <Button
                  className={chatFolder === "direct" ? "folder-pill active" : "folder-pill"}
                  onClick={() => setChatFolder("direct")}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Личные
                </Button>
                <Button
                  className={chatFolder === "group" ? "folder-pill active" : "folder-pill"}
                  onClick={() => setChatFolder("group")}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Комнаты
                </Button>
              </div>

              <div className="telegram-chat-list">
                {filteredChatRooms.length === 0 ? <p className="subtle-text">Чаты пока не появились.</p> : null}
                {filteredChatRooms.map((room) => {
                  const roomTitle = room.isDirect && currentUserId ? getDirectPeerName(room, currentUserId) : room.title;
                  const preview = room.lastMessage
                    ? room.isDirect
                      ? room.lastMessage.text || "Фото"
                      : `${room.lastMessage.authorNickname}: ${room.lastMessage.text || "Фото"}`
                    : room.isDirect
                      ? "Личный чат без сообщений"
                      : room.joinKey
                        ? `Ключ входа: ${room.joinKey}`
                        : "Комната без сообщений";

                  return (
                    <button
                      className={
                        room.id === selectedRoomId
                          ? `chat-list-item ${getRoomTone(room)}-chat active`
                          : `chat-list-item ${getRoomTone(room)}-chat`
                      }
                      key={room.id}
                      onClick={() => {
                        setSelectedRoomId(room.id);
                        setSidebarSection("chats");
                      }}
                      type="button"
                    >
                      <span className="chat-list-avatar">{getAvatarLabel(roomTitle)}</span>
                      <span className="chat-list-meta">
                        <span className="chat-list-head">
                          <strong>{roomTitle}</strong>
                          <small>{room.lastMessage ? formatMessageTime(room.lastMessage.createdAt) : ""}</small>
                        </span>
                        <span className="chat-list-subtitle">{preview}</span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="telegram-online-strip">
                {sidebarOnlineUsers.map((user) => (
                  <div className="online-bubble" key={user.id}>
                    <span className="online-dot" />
                    <span>{user.id === currentUserId ? "Вы сейчас в сети" : `${user.nickname} в сети`}</span>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {sidebarSection === "contacts" ? (
            <section className="sidebar-panel">
              <div className="sidebar-panel-head">
                <div>
                  <p className="eyebrow">Контакты</p>
                  <h3>Люди</h3>
                </div>
                <span>{filteredContacts.length}</span>
              </div>

              <form className="form-stack compact-form" onSubmit={lookupFriendById}>
                <TextField
                  fullWidth
                  label="Friend ID"
                  onChange={(event) => setFriendIdQuery(event.target.value.toUpperCase())}
                  placeholder="Например, FAM-12AB34CD"
                  value={friendIdQuery}
                  variant="filled"
                />
                <Button disabled={lookupSubmitting} type="submit" variant="premium">
                  Найти по ID
                </Button>
              </form>

              {friendLookup?.user ? (
                <div className="lookup-card">
                  <div className="contact-header">
                    <strong>{friendLookup.user.nickname}</strong>
                    <span>{friendLookup.user.publicId}</span>
                  </div>
                  <small>
                    {friendLookup.isContact
                      ? "Уже в контактах"
                      : friendLookup.hasIncomingRequest
                        ? "Есть входящий запрос"
                        : friendLookup.hasOutgoingRequest
                          ? "Запрос уже отправлен"
                          : "Можно отправить запрос в друзья"}
                  </small>
                  <Button
                    className="mini-button"
                    disabled={
                      friendRequestSubmitting ||
                      friendLookup.isContact ||
                      friendLookup.hasIncomingRequest ||
                      friendLookup.hasOutgoingRequest
                    }
                    onClick={() => {
                      void sendFriendRequest();
                    }}
                    type="button"
                    variant="premium"
                  >
                    Отправить запрос
                  </Button>
                </div>
              ) : null}

              <div className="telegram-chat-list">
                {filteredContacts.length === 0 ? <p className="subtle-text">Контактов пока нет.</p> : null}
                {filteredContacts.map((user) => {
                  const directRoom = directRoomsByUserId.get(user.id);
                  const isSelectedDirectChat = directRoom?.id === selectedRoomId;

                  return (
                    <button
                      className={isSelectedDirectChat ? "chat-list-item direct-chat active" : "chat-list-item direct-chat"}
                      disabled={openingDirectChatUserId === user.id}
                      key={user.id}
                      onClick={() => {
                        void openDirectChat(user.id);
                      }}
                      type="button"
                    >
                      <span className="chat-list-avatar">{getAvatarLabel(user.nickname)}</span>
                      <span className="chat-list-meta">
                        <span className="chat-list-head">
                          <strong>{user.nickname}</strong>
                          <small>{formatShortPresence(onlineUserIdSet.has(user.id))}</small>
                        </span>
                        <span className="chat-list-subtitle">{user.about || user.publicId}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ) : null}

          {sidebarSection === "requests" ? (
            <section className="sidebar-panel">
              <div className="sidebar-panel-head">
                <div>
                  <p className="eyebrow">Новые</p>
                  <h3>Запросы в контакты</h3>
                </div>
                <span>{incomingRequests.length + outgoingRequests.length}</span>
              </div>

              <div className="request-section-title">Входящие</div>
              <div className="contact-list">
                {incomingRequests.length === 0 ? <p className="subtle-text">Входящих запросов пока нет.</p> : null}
                {incomingRequests.map((request) => (
                  <div className="request-card" key={request.id}>
                    <div className="contact-header">
                      <strong>{request.user.nickname}</strong>
                      <span>{request.user.publicId}</span>
                    </div>
                    <div className="request-actions">
                      <Button
                        className="mini-button"
                        disabled={friendDecisionId === request.id}
                        onClick={() => {
                          void respondToFriendRequest(request.id, "accept");
                        }}
                        type="button"
                        variant="premium"
                      >
                        Принять
                      </Button>
                      <Button
                        className="secondary-button mini-button"
                        disabled={friendDecisionId === request.id}
                        onClick={() => {
                          void respondToFriendRequest(request.id, "decline");
                        }}
                        type="button"
                        variant="secondary"
                      >
                        Отклонить
                      </Button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="request-section-title">Исходящие</div>
              <div className="contact-list">
                {outgoingRequests.length === 0 ? <p className="subtle-text">Вы ещё никому не писали.</p> : null}
                {outgoingRequests.map((request) => (
                  <div className="contact-row" key={request.id}>
                    <div className="contact-header">
                      <strong>{request.user.nickname}</strong>
                      <span>{request.user.publicId}</span>
                    </div>
                    <small className="subtle-text">Ожидает подтверждения</small>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {sidebarSection === "rooms" ? (
            <section className="sidebar-panel">
              <div className="sidebar-panel-head">
                <div>
                  <p className="eyebrow">Комнаты</p>
                  <h3>Папки и группы</h3>
                </div>
                <span>{visibleGroupRooms.length}</span>
              </div>

              <div className="telegram-chat-list">
                {visibleGroupRooms.map((room) => (
                    <button
                    className={room.id === selectedRoomId ? "chat-list-item group-chat active" : "chat-list-item group-chat"}
                    key={room.id}
                    onClick={() => {
                      setSelectedRoomId(room.id);
                      setSidebarSection("chats");
                    }}
                    type="button"
                  >
                    <span className="chat-list-avatar">{getAvatarLabel(room.title)}</span>
                    <span className="chat-list-meta">
                      <span className="chat-list-head">
                        <strong>{room.title}</strong>
                        <small>{room.memberNames.length} участ.</small>
                      </span>
                      <span className="chat-list-subtitle">
                        {room.joinKey ? `Ключ: ${room.joinKey}` : "Общая комната"}
                      </span>
                    </span>
                  </button>
                ))}
              </div>

              <div className="room-actions-grid">
                <form className="form-stack compact-form" onSubmit={createRoom}>
                  <TextField
                    fullWidth
                    label="Название новой комнаты"
                    onChange={(event) => setRoomTitle(event.target.value)}
                    value={roomTitle}
                    variant="filled"
                  />
                  <Button disabled={roomCreating} type="submit" variant="premium">
                    Создать комнату
                  </Button>
                </form>

                <form className="form-stack compact-form" onSubmit={joinRoom}>
                  <TextField
                    fullWidth
                    label="Вход по ключу"
                    onChange={(event) => setRoomJoinKey(event.target.value.toUpperCase())}
                    placeholder="ROOM-12AB34CD"
                    value={roomJoinKey}
                    variant="filled"
                  />
                  <Button disabled={roomJoining} type="submit" variant="secondary">
                    Войти
                  </Button>
                </form>

                {currentRoom && !currentRoom.isDirect ? (
                  <div className="group-admin-card">
                    <div className="sidebar-panel-head compact">
                      <div>
                        <p className="eyebrow">Роли комнаты</p>
                        <h3>{currentRoom.title}</h3>
                      </div>
                      <span>{formatRoleLabel(currentRoom.currentUserRole)}</span>
                    </div>
                    <p className="subtle-text">
                      {currentRoom.canManageMembers
                        ? "Вы админ этой комнаты: можете менять роли, удалять людей и управлять доступом."
                        : currentRoom.canInviteMembers
                          ? "У вас базовая роль: можно писать и делиться ключом комнаты."
                          : "У вас роль читателя: доступ только на чтение без отправки сообщений и приглашений."}
                    </p>
                    <div className="member-role-list">
                      {currentRoom.members.map((member) => {
                        const isSelf = member.userId === currentUserId;
                        return (
                          <div className="member-role-row" key={member.userId}>
                            <div className="member-role-copy">
                              <strong>{member.nickname}{isSelf ? " (вы)" : ""}</strong>
                              <span>{member.publicId}</span>
                            </div>
                            <div className="member-role-actions">
                              {currentRoom.canManageMembers && !isSelf ? (
                                <select
                                  disabled={memberActionKey === `role:${currentRoom.id}:${member.userId}`}
                                  onChange={(event) => {
                                    void changeRoomMemberRole(
                                      currentRoom.id,
                                      member.userId,
                                      event.target.value as RoomMemberRole
                                    );
                                  }}
                                  value={member.role}
                                >
                                  <option value="admin">Админ</option>
                                  <option value="basic">Базовый</option>
                                  <option value="reader">Читатель</option>
                                </select>
                              ) : (
                                <span className={`role-badge role-${member.role}`}>{formatRoleLabel(member.role)}</span>
                              )}
                              {currentRoom.canManageMembers && !isSelf ? (
                                <button
                                  className="secondary-button mini-button danger-button"
                                  disabled={memberActionKey === `remove:${currentRoom.id}:${member.userId}`}
                                  onClick={() => {
                                    void removeRoomMember(currentRoom.id, member.userId, member.nickname);
                                  }}
                                  type="button"
                                >
                                  Удалить
                                </button>
                              ) : null}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
              </div>
            </section>
          ) : null}

          {sidebarSection === "calls" ? (
            <section className="sidebar-panel">
              <div className="sidebar-panel-head">
                <div>
                  <p className="eyebrow">Звонки</p>
                  <h3>Голосовые 1-на-1</h3>
                </div>
                <span>{callEntries.length}</span>
              </div>

              <div className="telegram-chat-list">
                {callEntries.length === 0 ? <p className="subtle-text">Добавьте контакты, чтобы звонить им по ID.</p> : null}
                {callEntries.map(({ user, directRoom, isActive, isOnline, subtitle }) => (
                  <div className="call-list-row" key={user.id}>
                    <button
                      className={
                        directRoom?.id === selectedRoomId || isActive ? "chat-list-item active" : "chat-list-item"
                      }
                      disabled={openingDirectChatUserId === user.id}
                      onClick={() => {
                        void openDirectChat(user.id);
                      }}
                      type="button"
                    >
                      <span className="chat-list-avatar">{getAvatarLabel(user.nickname)}</span>
                      <span className="chat-list-meta">
                        <span className="chat-list-head">
                          <strong>{user.nickname}</strong>
                          <small>{formatShortPresence(isOnline)}</small>
                        </span>
                        <span className="chat-list-subtitle">{user.about || subtitle}</span>
                      </span>
                    </button>
                    <button
                      className={isActive ? "mini-button call-quick-button active" : "mini-button call-quick-button"}
                      disabled={openingDirectChatUserId === user.id || (callState.status !== "idle" && !isActive)}
                      onClick={() => {
                        void startCallWithContact(user);
                      }}
                      type="button"
                    >
                      {isActive ? "В эфире" : "Позвонить"}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {sidebarSection === "settings" ? (
            <section className="sidebar-panel">
              <div className="sidebar-panel-head">
                <div>
                  <p className="eyebrow">Настройки</p>
                  <h3>Профиль и комфорт</h3>
                </div>
              </div>

              <form className="settings-profile-card" onSubmit={saveProfile}>
                <div className="settings-profile-hero">
                  <Avatar className="settings-profile-avatar">{getAvatarLabel(session?.user.nickname ?? "F")}</Avatar>
                  <div className="settings-profile-copy">
                    <strong>{session?.user.nickname}</strong>
                    <span>{session?.user.about || "Семейный профиль без лишних данных"}</span>
                    <small>{session?.user.publicId}</small>
                  </div>
                </div>
                {editingProfile ? (
                  <div className="settings-edit-grid">
                    <TextField
                      fullWidth
                      label="Имя профиля"
                      onChange={(event) => setProfileNickname(event.target.value)}
                      value={profileNickname}
                      variant="filled"
                    />
                    <TextField
                      fullWidth
                      label="О себе"
                      maxRows={4}
                      multiline
                      onChange={(event) => setProfileAbout(event.target.value)}
                      rows={3}
                      value={profileAbout}
                      variant="filled"
                    />
                    <div className="settings-profile-actions">
                      <Button disabled={profileSubmitting} type="submit" variant="premium">
                        Сохранить профиль
                      </Button>
                      <Button
                        className="secondary-button"
                        onClick={() => {
                          setEditingProfile(false);
                          setProfileNickname(session?.user.nickname ?? "");
                          setProfileAbout(session?.user.about ?? "");
                        }}
                        type="button"
                        variant="secondary"
                      >
                        Отмена
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="settings-profile-actions">
                    <Button
                      className="secondary-button"
                      onClick={() => setEditingProfile(true)}
                      type="button"
                      variant="secondary"
                    >
                      Редактировать профиль
                    </Button>
                    <Button className="secondary-button" onClick={copyFriendId} type="button" variant="secondary">
                      Скопировать Friend ID
                    </Button>
                  </div>
                )}
              </form>

              <div className="settings-grid premium-settings-grid">
                {settingsSections.map((item) => {
                  const Icon = item.icon;
                  return (
                    <Paper
                      className={
                        settingsPane === item.id
                          ? `setting-row setting-accent-${item.accent} active`
                          : `setting-row setting-accent-${item.accent}`
                      }
                      elevation={0}
                      key={item.id}
                      onClick={() => setSettingsPane(item.id)}
                      role="button"
                      tabIndex={0}
                    >
                      <div className="setting-row-main">
                        <span className="setting-icon-shell">
                          <Icon fontSize="small" />
                        </span>
                        <div className="setting-copy">
                          <span>{item.label}</span>
                          <small>{item.id === "theme" ? activeThemePreset.label : item.value}</small>
                        </div>
                      </div>
                      <ArrowForwardIosRoundedIcon className="setting-chevron" fontSize="inherit" />
                    </Paper>
                  );
                })}
                <Paper className="settings-note-card" elevation={0}>
                  <strong>Пространство: {session?.space.name}</strong>
                  <span>TTL сообщений: {session?.space.messageTtlHours} ч</span>
                  <p className="subtle-text">
                    Аккаунт можно редактировать без телефона и email, а доступ к группам управляется ролями и ключами.
                  </p>
                </Paper>
              </div>
            </section>
          ) : null}
        </div>
      </aside>

      <main className="chat-panel">
        {sidebarSection === "settings" ? (
          <section className="settings-detail-panel">
            <header className="settings-detail-header">
              <button
                className="settings-back-button"
                onClick={() => {
                  setSidebarSection("chats");
                  setSettingsPane("general");
                }}
                type="button"
              >
                <ArrowForwardIosRoundedIcon fontSize="inherit" />
                Назад
              </button>
              <h1>
                {settingsPane === "general"
                  ? "Общие настройки"
                  : settingsPane === "privacy"
                    ? "Конфиденциальность и безопасность"
                    : activeSettingsSection.label}
              </h1>
            </header>
            {renderSettingsDetail()}
          </section>
        ) : currentRoom ? (
          <>
            <header className="chat-header">
              <button
                className="mobile-chat-back"
                onClick={() => setSelectedRoomId(null)}
                type="button"
              >
                <ArrowForwardIosRoundedIcon fontSize="inherit" />
                Чаты
              </button>
              <div>
                <p className="eyebrow">
                  {currentRoom.isGeneral
                    ? "Общая комната"
                    : currentRoom.isDirect
                      ? "Личный чат"
                      : "Комната"}
                </p>
                <h1>
                  {currentRoom.isDirect && currentUserId
                    ? getDirectPeerName(currentRoom, currentUserId)
                    : currentRoom.title}
                </h1>
                {currentRoom.isDirect && currentDirectPeer ? (
                  <p className="chat-subtitle">
                    {currentDirectPeer.publicId} ·{" "}
                    {formatShortPresence(onlineUserIdSet.has(currentDirectPeer.id))}
                  </p>
                ) : null}
                {!currentRoom.isDirect && currentRoom.joinKey ? (
                  <p className="chat-subtitle">
                    {currentRoom.canInviteMembers
                      ? `Ключ входа: ${currentRoom.joinKey}`
                      : "Ключ комнаты скрыт для роли читателя"}
                  </p>
                ) : null}
              </div>
              <div className="chat-header-actions">
                {currentRoom.isDirect && currentDirectPeer ? (
                  <Button
                    className="secondary-button"
                    disabled={callState.status !== "idle"}
                    onClick={() => {
                      void startCall();
                    }}
                    type="button"
                    variant="secondary"
                  >
                    <CallRoundedIcon fontSize="small" />
                    Позвонить
                  </Button>
                ) : null}
                {!currentRoom.isDirect && currentRoom.joinKey && currentRoom.canInviteMembers ? (
                  <Tooltip title="Скопировать ключ комнаты">
                    <IconButton className="toolbar-icon-button" onClick={copyCurrentRoomKey} size="small">
                      <KeyRoundedIcon fontSize="small" />
                    </IconButton>
                  </Tooltip>
                ) : null}
                <div className="participant-stack">
                  {roomParticipants.map((member) => (
                    <span className="participant-pill" key={member.userId}>
                      <span className={onlineUserIdSet.has(member.userId) ? "status-dot online" : "status-dot"} />
                      {member.nickname}
                      {!currentRoom?.isDirect ? (
                        <span className={`role-badge role-${member.role}`}>{formatRoleLabel(member.role)}</span>
                      ) : null}
                    </span>
                  ))}
                </div>
              </div>
            </header>

            <section className="message-stream" ref={messageStreamRef}>
              {isCurrentRoomLoading && !hasCurrentRoomHistory ? (
                <div className="message-status">Подгружаем историю комнаты…</div>
              ) : null}
              {hasCurrentRoomHistory && (currentMessages?.length ?? 0) === 0 ? (
                <div className="empty-state">
                  <h3>Комната пока молчит</h3>
                  <p>Напишите первое сообщение или поделитесь семейным фото.</p>
                </div>
              ) : (
                (currentMessages ?? []).map((message) => (
                  <article
                    className={message.authorId === currentUserId ? "message-card own" : "message-card"}
                    key={message.id}
                  >
                    <div className="message-meta">
                      <strong>{message.authorNickname}</strong>
                      <span>{formatMessageTime(message.createdAt)}</span>
                    </div>
                    {message.text ? <p>{message.text}</p> : null}
                    {message.attachment ? (
                      isAudioAttachment(message.attachment) ? (
                        <VoiceNoteBubble attachment={message.attachment} />
                      ) : isVideoNoteAttachment(message.attachment) ? (
                        <VideoNoteBubble attachment={message.attachment} />
                      ) : (
                        <a className="attachment-link" href={message.attachment.url} target="_blank" rel="noreferrer">
                          {message.attachment.mimeType.startsWith("image/") ? (
                            <img alt={message.attachment.originalName} src={message.attachment.url} />
                          ) : null}
                          {message.attachment.mimeType.startsWith("video/") ? (
                            <video controls playsInline src={message.attachment.url} />
                          ) : null}
                          {!message.attachment.mimeType.startsWith("image/") &&
                          !message.attachment.mimeType.startsWith("video/") ? (
                            <span className="attachment-file-icon">
                              <InsertDriveFileRoundedIcon fontSize="small" />
                            </span>
                          ) : null}
                          <span>{message.attachment.originalName}</span>
                        </a>
                      )
                    ) : null}
                    <small>{formatExpiry(message.expiresAt, countdownTick)}</small>
                  </article>
                ))
              )}
            </section>

            <form className="composer modern-composer" onSubmit={sendMessage}>
              <input
                accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
                disabled={!currentRoom.canSendMessages}
                onChange={(event) => selectComposerFile(event.target.files?.[0])}
                ref={photoInputRef}
                type="file"
              />
              <input
                accept="image/*"
                capture="environment"
                disabled={!currentRoom.canSendMessages}
                onChange={(event) => selectComposerFile(event.target.files?.[0])}
                ref={cameraInputRef}
                type="file"
              />
              <input
                accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime,audio/webm,audio/mp4,audio/mpeg,audio/aac,audio/ogg,application/pdf,text/plain"
                disabled={!currentRoom.canSendMessages}
                onChange={(event) => selectComposerFile(event.target.files?.[0])}
                ref={fileInputRef}
                type="file"
              />

              <div className="composer-toolbar">
                <div className="composer-menu-anchor">
                  <Tooltip title="Вложения">
                    <IconButton
                      className="composer-icon-button"
                      disabled={!currentRoom.canSendMessages}
                      onClick={() => {
                        setAttachmentMenuOpen((open) => !open);
                        setEmojiMenuOpen(false);
                      }}
                      type="button"
                    >
                      <AttachFileRoundedIcon />
                    </IconButton>
                  </Tooltip>
                  {attachmentMenuOpen ? (
                    <div className="attachment-menu">
                      <button onClick={() => photoInputRef.current?.click()} type="button">
                        <InsertPhotoRoundedIcon fontSize="small" />
                        Фото или видео
                      </button>
                      <button onClick={() => fileInputRef.current?.click()} type="button">
                        <InsertDriveFileRoundedIcon fontSize="small" />
                        Файл
                      </button>
                      <button onClick={() => cameraInputRef.current?.click()} type="button">
                        <PhotoCameraRoundedIcon fontSize="small" />
                        Камера
                      </button>
                      <button
                        onClick={() => {
                          void beginComposerRecording("video-note");
                        }}
                        type="button"
                      >
                        <VideocamRoundedIcon fontSize="small" />
                        Кружок
                      </button>
                      <button onClick={insertChecklist} type="button">
                        <ChecklistRoundedIcon fontSize="small" />
                        Список
                      </button>
                      <button
                        onClick={() => {
                          void insertLocation();
                        }}
                        type="button"
                      >
                        <LocationOnRoundedIcon fontSize="small" />
                        Местоположение
                      </button>
                    </div>
                  ) : null}
                </div>

                <TextField
                  className="composer-input"
                  disabled={!currentRoom.canSendMessages}
                  fullWidth
                  maxRows={5}
                  minRows={1}
                  multiline
                  onChange={(event) => setMessageText(event.target.value)}
                  onKeyDown={handleComposerKeyDown}
                  placeholder={currentRoom.canSendMessages ? "Сообщение..." : "У вас доступ только на чтение"}
                  value={messageText}
                  variant="filled"
                />

                <div className="composer-actions">
                  <Tooltip title="Подарок">
                    <IconButton
                      className="composer-icon-button"
                      disabled={!currentRoom.canSendMessages}
                      onClick={() => appendToMessage("Подарок для тебя ")}
                      type="button"
                    >
                      <CardGiftcardRoundedIcon />
                    </IconButton>
                  </Tooltip>
                  <div className="composer-menu-anchor">
                    <Tooltip title="Эмодзи">
                      <IconButton
                        className="composer-icon-button"
                        disabled={!currentRoom.canSendMessages}
                        onClick={() => {
                          setEmojiMenuOpen((open) => !open);
                          setAttachmentMenuOpen(false);
                        }}
                        type="button"
                      >
                        <SentimentSatisfiedRoundedIcon />
                      </IconButton>
                    </Tooltip>
                    {emojiMenuOpen ? (
                      <div className="emoji-menu">
                        {QUICK_EMOJIS.map((emoji) => (
                          <button
                            key={emoji}
                            onClick={() => {
                              appendToMessage(`${emoji} `);
                              setEmojiMenuOpen(false);
                            }}
                            type="button"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                  <Tooltip title="Голос">
                    <IconButton
                      className={recordingMode === "voice" ? "composer-icon-button recording" : "composer-icon-button"}
                      disabled={!currentRoom.canSendMessages || recordingMode === "video-note"}
                      onClick={() => {
                        if (recordingMode === "voice") {
                          stopComposerRecording();
                          return;
                        }

                        void beginComposerRecording("voice");
                      }}
                      type="button"
                    >
                      {recordingMode === "voice" ? <StopRoundedIcon /> : <MicRoundedIcon />}
                    </IconButton>
                  </Tooltip>
                  <Tooltip title="Кружок">
                    <IconButton
                      className={
                        recordingMode === "video-note" ? "composer-icon-button recording video-note-recording" : "composer-icon-button"
                      }
                      disabled={!currentRoom.canSendMessages || recordingMode === "voice"}
                      onClick={() => {
                        if (recordingMode === "video-note") {
                          stopComposerRecording();
                          return;
                        }

                        void beginComposerRecording("video-note");
                      }}
                      type="button"
                    >
                      {recordingMode === "video-note" ? <StopRoundedIcon /> : <VideocamRoundedIcon />}
                    </IconButton>
                  </Tooltip>
                  {currentRoom.canSendMessages ? (
                    <Tooltip title="Отправить Enter">
                      <IconButton
                        className="composer-send-button"
                        disabled={messageSubmitting || isRecording || (!messageText.trim() && !selectedFile)}
                        type="submit"
                      >
                        <SendRoundedIcon />
                      </IconButton>
                    </Tooltip>
                  ) : null}
                </div>
              </div>

              {isRecording && recordingStartedAt ? (
                <div className={`composer-recording-status ${recordingMode === "video-note" ? "video-note" : ""}`}>
                  <span className="composer-recording-pulse" />
                  <strong>{recordingMode === "voice" ? "Запись голосового" : "Запись кружка"}</strong>
                  <small>{formatRecordingDuration(recordingStartedAt, recordingTick)}</small>
                </div>
              ) : null}

              {selectedFile ? (
                <div className="composer-attachment-preview">
                  <span>{selectedFile.name}</span>
                  <small>{Math.ceil(selectedFile.size / 1024)} КБ</small>
                  <IconButton className="composer-remove-file" onClick={removeSelectedFile} size="small" type="button">
                    <CloseRoundedIcon fontSize="small" />
                  </IconButton>
                </div>
              ) : null}

              {recordingMode === "video-note" && recordingStartedAt ? (
                <div className="composer-video-preview-shell">
                  <video autoPlay className="composer-video-preview" muted playsInline ref={recordingPreviewVideoRef} />
                  <div className="composer-video-preview-copy">
                    <strong>Вы в кадре</strong>
                    <small>Запишите кружок, проверьте кадр и нажмите стоп, когда будете готовы отправить.</small>
                  </div>
                </div>
              ) : null}

              {!currentRoom.canSendMessages ? (
                <span className="read-only-note">Читатель не может отправлять сообщения и файлы.</span>
              ) : (
                <span className="composer-hint">
                  {settingsValues.enterToSend ? "Enter отправляет, Shift+Enter переносит строку" : "Enter переносит строку"}
                </span>
              )}
            </form>
          </>
        ) : (
          <section className="empty-state wide">
            <BrandMark size={64} />
            <h3>Выберите диалог в {BRAND_NAME}</h3>
            <p>Слева находятся чаты, контакты, комнаты по ключу, звонки и настройки аккаунта.</p>
          </section>
        )}
        {callState.status !== "idle" ? (
          <section className="call-overlay">
            <div className="call-overlay-panel">
              <p className="eyebrow">{BRAND_NAME} Voice</p>
              <h3>{callState.peer?.nickname ?? "Собеседник"}</h3>
              <p className="call-status">{callStatusText}</p>
              <div className="call-chip-row">
                <span className="call-chip">{callState.peer?.publicId ?? "PRIVATE"}</span>
                <span className="call-chip">{callSpeakerEnabled ? "Динамик активен" : "Тихий режим"}</span>
                <span className="call-chip">{callVolume}% громкости</span>
              </div>
              <p className="subtle-text">
                Аудио идёт через WebRTC, не сохраняется в истории и не пишется в хранилище браузера. Сетевые метаданные полностью не исчезают.
              </p>

              <div className="call-settings-grid">
                <button className={callState.muted ? "call-control muted" : "call-control"} onClick={toggleMute} type="button">
                  {callState.muted ? <MicOffRoundedIcon /> : <MicRoundedIcon />}
                  <span>{callState.muted ? "Микрофон выключен" : "Микрофон включён"}</span>
                </button>
                <button
                  className={callSpeakerEnabled ? "call-control active" : "call-control"}
                  onClick={toggleSpeakerMode}
                  type="button"
                >
                  {callSpeakerEnabled ? <VolumeUpRoundedIcon /> : <VolumeOffRoundedIcon />}
                  <span>{callSpeakerEnabled ? "Динамик включён" : "Динамик приглушён"}</span>
                </button>
              </div>

              <label className="call-volume-slider" htmlFor="call-volume-range">
                <span>Громкость звонка</span>
                <input
                  id="call-volume-range"
                  max={100}
                  min={0}
                  onChange={(event) => setCallVolume(Number(event.target.value))}
                  type="range"
                  value={callVolume}
                />
              </label>

              <div className="call-actions">
                {callState.status === "incoming" ? (
                  <>
                    <button
                      onClick={() => {
                        void acceptIncomingCall();
                      }}
                      type="button"
                    >
                      Принять
                    </button>
                    <button
                      className="secondary-button danger"
                      onClick={() => {
                        void declineIncomingCall();
                      }}
                      type="button"
                    >
                      <CallEndRoundedIcon fontSize="small" />
                      Отклонить
                    </button>
                  </>
                ) : null}
                {callState.status === "outgoing" || callState.status === "active" ? (
                  <button
                    className="danger"
                    onClick={() => {
                      void endCall();
                    }}
                    type="button"
                  >
                    <CallEndRoundedIcon fontSize="small" />
                    Завершить
                  </button>
                ) : null}
              </div>
            </div>
          </section>
        ) : null}
        <audio autoPlay playsInline ref={remoteAudioRef} />
        {info ? <p className="info-text sticky-info">{info}</p> : null}
        {callError ? <p className="error-text sticky-error">{callError}</p> : null}
        {error ? <p className="error-text sticky-error">{error}</p> : null}
      </main>
    </div>
  );
}
