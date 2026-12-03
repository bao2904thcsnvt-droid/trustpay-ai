import { useSyncExternalStore } from "react";
import { createPersistentStore } from "@/lib/store/persistent-store";
import { sha256HexSync } from "@/lib/crypto/sha256";
import type { StoredLinkedAccount } from "@/lib/hub/hub-store";

/**
 * Trung tâm An ninh Thanh toán (SOC Live Store) & Chính sách Bảo vệ Nâng cao:
 *  1. Két sắt mồi khẩn cấp (Duress PIN / Decoy Vault) + Cảnh báo SOS kèm tọa độ GPS thật.
 *  2. Khóa giao dịch theo vị trí (Geo-Fencing Safe Zone 500m, >= 3.000.000đ) & Giờ giới nghiêm (00:00–05:00, trễ 30s + Sinh trắc học).
 *  3. Luồng sự kiện bảo mật thời gian thực (100% sự kiện thật phát sinh từ phiên sử dụng, đồng bộ đa tab qua localStorage).
 */

export const SOC_STORAGE_KEY = "trustpay-ai.soc.v1";
export const MAX_SOC_EVENTS = 150;

/** Bán kính Vùng an toàn mặc định (500 mét). */
export const SAFE_ZONE_RADIUS_METERS = 500;
/** Ngưỡng giao dịch ngoài Vùng an toàn bắt buộc nâng rủi ro CAO + Mã PIN Người giám hộ (3.000.000đ). */
export const GEOFENCE_HIGH_RISK_AMOUNT_VND = 3_000_000;
/** Khung giờ giới nghiêm ban đêm: 00:00 – 05:00 sáng. */
export const CURFEW_START_HOUR = 0;
export const CURFEW_END_HOUR = 5;
/** Thời gian khóa trễ suy nghĩ trong giờ giới nghiêm (30 giây). */
export const CURFEW_DELAY_SECONDS = 30;
/** Số dư hiển thị trong Ví mồi khi kích hoạt Duress PIN (350.000đ). */
export const DECOY_VAULT_BALANCE_VND = 350_000;
/** Mã PIN Người giám hộ mặc định (6 chữ số, lưu dạng băm SHA-256). */
export const DEFAULT_GUARDIAN_PIN = "888888";
export const DEFAULT_SECURITY_SALT = "trustpay-soc-v1";

export type SocEventKind =
  | "DURESS_SOS"
  | "PANIC_LOCK"
  | "ANTI_RAT_ALERT"
  | "DEVICE_BINDING"
  | "VOICE_SCAM_ALERT"
  | "PHISHING_BLOCKED"
  | "BEHAVIORAL_ANOMALY"
  | "REMOTE_GUARDIAN"
  | "CLOUD_SYNC"
  | "GEOFENCE_ALERT"
  | "CURFEW_LOCK"
  | "QR_BLOCKED"
  | "AI_HIGH_RISK"
  | "REAL_TRANSFER"
  | "BANK_WEBHOOK";

export type SocEventSeverity = "INFO" | "WARNING" | "CRITICAL";

export interface TrustedDeviceState {
  bound: boolean;
  deviceId: string;
  label: string;
  credentialId: string | null;
  boundAt: string | null;
}

export interface SeniorShieldConfig {
  enabled: boolean;
  /** Hạn mức trần cho người nhận lần đầu khi bật Senior Shield (mặc định 5.000.000đ). */
  maxStrangerTransferVnd: number;
  /** Đọc to cảnh báo bằng giọng nói tiếng Việt (Web Speech Synthesis). */
  voiceGuidanceEnabled: boolean;
  /** Phóng to chữ và nút bấm quan trọng cho người lớn tuổi. */
  largeUiText: boolean;
}

export interface RemoteGuardianConfig {
  enabled: boolean;
  guardianName: string;
  contactHint: string;
  notifyOnHighRisk: boolean;
  notifyOnPanicOrDuress: boolean;
  lastAlertAt: string | null;
}

export interface CloudSyncState {
  /** Mã Két Đồng Bộ đa thiết bị (>= 8 ký tự, chỉ gửi bản băm SHA-256 lên đám mây). */
  syncCode: string | null;
  lastSyncedAt: string | null;
  mode: "cloud-redis" | "local-only";
  pushAlertsEnabled: boolean;
}

export interface GpsCoordinates {
  lat: number;
  lng: number;
  accuracyMeters?: number | null;
}

export interface SafeZoneConfig {
  enabled: boolean;
  label: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  updatedAt: string;
}

export interface SocSecurityEvent {
  id: string;
  timestamp: string;
  kind: SocEventKind;
  severity: SocEventSeverity;
  title: string;
  detail: string;
  amountVnd?: number | null;
  gps?: GpsCoordinates | null;
  deviceInfo?: string | null;
}

export interface SocState {
  schemaVersion: 1;
  /** Băm SHA-256 của Mã PIN Khẩn cấp (Két sắt mồi); `null` nếu chưa thiết lập. */
  duressPinHash: string | null;
  duressPinSalt: string;
  /** Trạng thái phiên hiện tại có đang mở trong Két sắt mồi hay không. */
  duressActive: boolean;
  duressActivatedAt: string | null;
  /** Băm SHA-256 của Mã PIN Người giám hộ (dùng mở khóa khi giao dịch >= 3tr ngoài Safe Zone). */
  guardianPinHash: string;
  guardianPinSalt: string;
  /** Cấu hình Vùng an toàn (Nhà riêng / Cơ quan — bán kính 500m). */
  safeZone: SafeZoneConfig | null;
  /** Tọa độ GPS thực tế gần nhất của thiết bị. */
  lastKnownGps: GpsCoordinates | null;
  /** Tùy chọn mô phỏng tọa độ ngoài Vùng an toàn (> 500m) để kiểm thử thực tế tại chỗ. */
  simulateOutsideSafeZone: boolean;
  /** Tùy chọn bật cưỡng bức chế độ Giờ giới nghiêm (00:00–05:00) để kiểm thử ban ngày. */
  simulateCurfewHour: boolean;
  /** Khóa khẩn cấp 1-chạm (Panic Lock) — đóng băng toàn bộ luồng thanh toán cho đến khi mở bằng Sinh trắc học + PIN chủ. */
  panicLocked: boolean;
  panicLockedAt: string | null;
  panicLockReason: string | null;
  /** Định danh thiết bị phần cứng tin cậy (Hardware Device Binding & WebAuthn Passkey). */
  trustedDevice: TrustedDeviceState;
  /** Chế độ Bảo vệ Người cao tuổi (Senior Shield) — khóa hạn mức người lạ + đọc giọng nói tiếng Việt. */
  seniorShield: SeniorShieldConfig;
  /** Cấu hình Người giám hộ từ xa (Telegram Bot / Webhook OTP). */
  remoteGuardian: RemoteGuardianConfig;
  /** Trạng thái Đồng bộ Đám mây Đa thiết bị & Thông báo Đẩy (Upstash Redis + Push). */
  cloudSync: CloudSyncState;
  /** Nhật ký sự kiện bảo mật thật theo thời gian thực (mới nhất đứng đầu). */
  events: SocSecurityEvent[];
}

export function hashSecurityPin(pin: string, salt: string): string {
  return sha256HexSync(`${salt}:${pin}`);
}

export function isValidSixDigitPin(pin: string): boolean {
  return /^\d{6}$/.test(pin);
}

export function createDefaultSocState(): SocState {
  return {
    schemaVersion: 1,
    duressPinHash: null,
    duressPinSalt: DEFAULT_SECURITY_SALT,
    duressActive: false,
    duressActivatedAt: null,
    guardianPinHash: hashSecurityPin(DEFAULT_GUARDIAN_PIN, DEFAULT_SECURITY_SALT),
    guardianPinSalt: DEFAULT_SECURITY_SALT,
    safeZone: null,
    lastKnownGps: null,
    simulateOutsideSafeZone: false,
    simulateCurfewHour: false,
    panicLocked: false,
    panicLockedAt: null,
    panicLockReason: null,
    trustedDevice: {
      bound: false,
      deviceId: "UNBOUND-DEVICE",
      label: "Thiết bị mới chưa xác thực",
      credentialId: null,
      boundAt: null,
    },
    seniorShield: {
      enabled: false,
      maxStrangerTransferVnd: 5_000_000,
      voiceGuidanceEnabled: true,
      largeUiText: true,
    },
    remoteGuardian: {
      enabled: true,
      guardianName: "Người thân Giám hộ",
      contactHint: "Telegram Bot / Webhook",
      notifyOnHighRisk: true,
      notifyOnPanicOrDuress: true,
      lastAlertAt: null,
    },
    cloudSync: {
      syncCode: null,
      lastSyncedAt: null,
      mode: "local-only",
      pushAlertsEnabled: false,
    },
    events: [],
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function sanitizeGps(raw: unknown): GpsCoordinates | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const lat = typeof rec.lat === "number" && Number.isFinite(rec.lat) ? rec.lat : Number.NaN;
  const lng = typeof rec.lng === "number" && Number.isFinite(rec.lng) ? rec.lng : Number.NaN;
  if (Number.isNaN(lat) || Number.isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return null;
  }
  const acc =
    typeof rec.accuracyMeters === "number" && Number.isFinite(rec.accuracyMeters) && rec.accuracyMeters >= 0
      ? Math.round(rec.accuracyMeters)
      : null;
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)), accuracyMeters: acc };
}

function sanitizeSafeZone(raw: unknown): SafeZoneConfig | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const gps = sanitizeGps(rec);
  if (!gps) return null;
  const label = typeof rec.label === "string" && rec.label.trim() ? rec.label.trim().slice(0, 60) : "Nhà riêng / Cơ quan";
  const radius =
    typeof rec.radiusMeters === "number" && Number.isFinite(rec.radiusMeters) && rec.radiusMeters >= 50
      ? Math.min(10_000, Math.round(rec.radiusMeters))
      : SAFE_ZONE_RADIUS_METERS;
  const updatedAt =
    typeof rec.updatedAt === "string" && !Number.isNaN(Date.parse(rec.updatedAt))
      ? rec.updatedAt
      : new Date(0).toISOString();
  return {
    enabled: rec.enabled !== false,
    label,
    lat: gps.lat,
    lng: gps.lng,
    radiusMeters: radius,
    updatedAt,
  };
}

const VALID_KINDS: readonly SocEventKind[] = [
  "DURESS_SOS",
  "PANIC_LOCK",
  "ANTI_RAT_ALERT",
  "DEVICE_BINDING",
  "VOICE_SCAM_ALERT",
  "PHISHING_BLOCKED",
  "BEHAVIORAL_ANOMALY",
  "REMOTE_GUARDIAN",
  "CLOUD_SYNC",
  "GEOFENCE_ALERT",
  "CURFEW_LOCK",
  "QR_BLOCKED",
  "AI_HIGH_RISK",
  "REAL_TRANSFER",
  "BANK_WEBHOOK",
];
const VALID_SEVERITIES: readonly SocEventSeverity[] = ["INFO", "WARNING", "CRITICAL"];

function sanitizeSocEvent(raw: unknown): SocSecurityEvent | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = typeof rec.id === "string" ? rec.id.slice(0, 64) : "";
  const timestamp = typeof rec.timestamp === "string" ? rec.timestamp.slice(0, 40) : "";
  const kind = VALID_KINDS.find((k) => k === rec.kind);
  const severity = VALID_SEVERITIES.find((s) => s === rec.severity);
  const title = typeof rec.title === "string" ? rec.title.trim().slice(0, 140) : "";
  const detail = typeof rec.detail === "string" ? rec.detail.trim().slice(0, 320) : "";
  if (!id || !timestamp || !kind || !severity || !title) return null;
  const amountVnd =
    typeof rec.amountVnd === "number" && Number.isFinite(rec.amountVnd) && rec.amountVnd >= 0
      ? Math.round(rec.amountVnd)
      : null;
  return {
    id,
    timestamp,
    kind,
    severity,
    title,
    detail,
    amountVnd,
    gps: sanitizeGps(rec.gps),
    deviceInfo: typeof rec.deviceInfo === "string" ? rec.deviceInfo.slice(0, 160) : null,
  };
}

export function sanitizeSocState(raw: unknown): SocState {
  const defaults = createDefaultSocState();
  const rec = asRecord(raw);
  if (!rec) return defaults;

  const duressPinSalt =
    typeof rec.duressPinSalt === "string" && /^[A-Za-z0-9_-]{4,64}$/.test(rec.duressPinSalt)
      ? rec.duressPinSalt
      : DEFAULT_SECURITY_SALT;
  const duressPinHash =
    typeof rec.duressPinHash === "string" && /^[0-9a-f]{64}$/.test(rec.duressPinHash) ? rec.duressPinHash : null;

  const guardianPinSalt =
    typeof rec.guardianPinSalt === "string" && /^[A-Za-z0-9_-]{4,64}$/.test(rec.guardianPinSalt)
      ? rec.guardianPinSalt
      : DEFAULT_SECURITY_SALT;
  const guardianPinHash =
    typeof rec.guardianPinHash === "string" && /^[0-9a-f]{64}$/.test(rec.guardianPinHash)
      ? rec.guardianPinHash
      : hashSecurityPin(DEFAULT_GUARDIAN_PIN, guardianPinSalt);

  const events = Array.isArray(rec.events)
    ? rec.events
        .map(sanitizeSocEvent)
        .filter((item): item is SocSecurityEvent => item !== null)
        .slice(0, MAX_SOC_EVENTS)
    : [];

  const rawDevice = asRecord(rec.trustedDevice);
  const trustedDevice: TrustedDeviceState = rawDevice
    ? {
        bound: rawDevice.bound === true,
        deviceId: typeof rawDevice.deviceId === "string" && rawDevice.deviceId.trim() ? rawDevice.deviceId.slice(0, 64) : "UNBOUND-DEVICE",
        label: typeof rawDevice.label === "string" && rawDevice.label.trim() ? rawDevice.label.slice(0, 80) : "Thiết bị mới chưa xác thực",
        credentialId: typeof rawDevice.credentialId === "string" ? rawDevice.credentialId.slice(0, 128) : null,
        boundAt: typeof rawDevice.boundAt === "string" ? rawDevice.boundAt.slice(0, 40) : null,
      }
    : defaults.trustedDevice;

  const rawSenior = asRecord(rec.seniorShield);
  const seniorShield: SeniorShieldConfig = rawSenior
    ? {
        enabled: rawSenior.enabled === true,
        maxStrangerTransferVnd:
          typeof rawSenior.maxStrangerTransferVnd === "number" &&
          Number.isFinite(rawSenior.maxStrangerTransferVnd) &&
          rawSenior.maxStrangerTransferVnd >= 500_000
            ? Math.min(50_000_000, Math.round(rawSenior.maxStrangerTransferVnd))
            : 5_000_000,
        voiceGuidanceEnabled: rawSenior.voiceGuidanceEnabled !== false,
        largeUiText: rawSenior.largeUiText !== false,
      }
    : defaults.seniorShield;

  const rawGuardian = asRecord(rec.remoteGuardian);
  const remoteGuardian: RemoteGuardianConfig = rawGuardian
    ? {
        enabled: rawGuardian.enabled !== false,
        guardianName:
          typeof rawGuardian.guardianName === "string" && rawGuardian.guardianName.trim()
            ? rawGuardian.guardianName.trim().slice(0, 60)
            : "Người thân Giám hộ",
        contactHint:
          typeof rawGuardian.contactHint === "string" && rawGuardian.contactHint.trim()
            ? rawGuardian.contactHint.trim().slice(0, 80)
            : "Telegram Bot / Webhook",
        notifyOnHighRisk: rawGuardian.notifyOnHighRisk !== false,
        notifyOnPanicOrDuress: rawGuardian.notifyOnPanicOrDuress !== false,
        lastAlertAt: typeof rawGuardian.lastAlertAt === "string" ? rawGuardian.lastAlertAt.slice(0, 40) : null,
      }
    : defaults.remoteGuardian;

  const rawCloud = asRecord(rec.cloudSync);
  const cloudSync: CloudSyncState = rawCloud
    ? {
        syncCode:
          typeof rawCloud.syncCode === "string" && rawCloud.syncCode.trim().length >= 8
            ? rawCloud.syncCode.trim().slice(0, 48)
            : null,
        lastSyncedAt: typeof rawCloud.lastSyncedAt === "string" ? rawCloud.lastSyncedAt.slice(0, 40) : null,
        mode: rawCloud.mode === "cloud-redis" ? "cloud-redis" : "local-only",
        pushAlertsEnabled: rawCloud.pushAlertsEnabled === true,
      }
    : defaults.cloudSync;

  return {
    schemaVersion: 1,
    duressPinHash,
    duressPinSalt,
    duressActive: rec.duressActive === true && duressPinHash !== null,
    duressActivatedAt: typeof rec.duressActivatedAt === "string" ? rec.duressActivatedAt.slice(0, 40) : null,
    guardianPinHash,
    guardianPinSalt,
    safeZone: sanitizeSafeZone(rec.safeZone),
    lastKnownGps: sanitizeGps(rec.lastKnownGps),
    simulateOutsideSafeZone: rec.simulateOutsideSafeZone === true,
    simulateCurfewHour: rec.simulateCurfewHour === true,
    panicLocked: rec.panicLocked === true,
    panicLockedAt: typeof rec.panicLockedAt === "string" ? rec.panicLockedAt.slice(0, 40) : null,
    panicLockReason: typeof rec.panicLockReason === "string" ? rec.panicLockReason.slice(0, 180) : null,
    trustedDevice,
    seniorShield,
    remoteGuardian,
    cloudSync,
    events,
  };
}

export const socStore = createPersistentStore<SocState>({
  storageKey: SOC_STORAGE_KEY,
  createDefault: createDefaultSocState,
  sanitize: sanitizeSocState,
});

export function useSocState(): SocState {
  return useSyncExternalStore(socStore.subscribe, socStore.getSnapshot, socStore.getServerSnapshot);
}

// ------------------------------------------------------------------ Duress PIN & Guardian PIN

/** Thiết lập Mã PIN Khẩn cấp (Két sắt mồi). Trả về `false` nếu sai định dạng hoặc trùng PIN thật. */
export function setDuressPin(pin: string, salt: string, realPinHash?: string): boolean {
  if (!isValidSixDigitPin(pin) || !/^[A-Za-z0-9_-]{4,64}$/.test(salt)) return false;
  const candidateHash = hashSecurityPin(pin, salt);
  if (realPinHash && candidateHash === realPinHash) return false;
  socStore.setState((prev) => ({
    ...prev,
    duressPinSalt: salt,
    duressPinHash: candidateHash,
  }));
  return true;
}

export function clearDuressPin(): void {
  socStore.setState((prev) => ({
    ...prev,
    duressPinHash: null,
    duressActive: false,
    duressActivatedAt: null,
  }));
}

export function verifyDuressPin(state: SocState, pin: string): boolean {
  if (!state.duressPinHash || !isValidSixDigitPin(pin)) return false;
  return hashSecurityPin(pin, state.duressPinSalt) === state.duressPinHash;
}

export function setGuardianPin(pin: string, salt: string): boolean {
  if (!isValidSixDigitPin(pin) || !/^[A-Za-z0-9_-]{4,64}$/.test(salt)) return false;
  socStore.setState((prev) => ({
    ...prev,
    guardianPinSalt: salt,
    guardianPinHash: hashSecurityPin(pin, salt),
  }));
  return true;
}

export function verifyGuardianPin(state: SocState, pin: string): boolean {
  return isValidSixDigitPin(pin) && hashSecurityPin(pin, state.guardianPinSalt) === state.guardianPinHash;
}

export function setDuressActive(active: boolean, nowIso: string = new Date().toISOString()): void {
  socStore.setState((prev) => ({
    ...prev,
    duressActive: active,
    duressActivatedAt: active ? nowIso : null,
  }));
}

/** Tài khoản ngân hàng mồi hiển thị khi người dùng mở khóa bằng Mã PIN Khẩn cấp (350.000đ). */
export function createDecoyLinkedAccount(holderHint?: string): StoredLinkedAccount {
  return {
    id: "ACC-DECOY-VAULT",
    institutionCode: "ICB",
    accountNumber: "103800292049",
    last4: "2049",
    holderName: holderHint && holderHint.trim() ? holderHint.trim() : "NGUYEN VAN A",
    demo: false,
    accountType: "CHECKING",
    verifiedAt: null,
    verifyMethod: null,
    referenceBalance: DECOY_VAULT_BALANCE_VND,
    sepayQrPayload: null,
  };
}

// ------------------------------------------------------------------ Geo-Fencing (500m) & Curfew (00:00–05:00)

/** Công thức Haversine tính khoảng cách mặt cầu giữa 2 tọa độ GPS (mét). */
export function computeDistanceMeters(a: GpsCoordinates, b: GpsCoordinates): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6_371_000; // Bán kính Trái Đất (m)
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  return Math.round(R * c);
}

export interface GeoFenceDecision {
  triggered: boolean;
  outsideSafeZone: boolean;
  distanceMeters: number | null;
  requireGuardianPin: boolean;
  upliftToHighRisk: boolean;
  reason: string | null;
}

/**
 * Đánh giá khóa giao dịch theo vị trí (Geo-Fencing):
 * Nếu bật Vùng an toàn (bán kính 500m) và giao dịch >= 3.000.000đ thực hiện ngoài vùng an toàn,
 * tự động nâng mức rủi ro lên CAO và bắt buộc xác thực Mã PIN Người giám hộ.
 */
export function evaluateGeoFence(input: {
  amountVnd: number;
  safeZone: SafeZoneConfig | null;
  currentGps: GpsCoordinates | null;
  simulateOutside?: boolean;
}): GeoFenceDecision {
  const { amountVnd, safeZone, currentGps, simulateOutside = false } = input;
  if (!safeZone || !safeZone.enabled) {
    return {
      triggered: false,
      outsideSafeZone: false,
      distanceMeters: null,
      requireGuardianPin: false,
      upliftToHighRisk: false,
      reason: null,
    };
  }

  // Nếu bật chế độ kiểm thử ngoài vùng an toàn tại chỗ → dịch tọa độ lệch ~2.4km
  const effectiveGps: GpsCoordinates | null = simulateOutside
    ? { lat: Number((safeZone.lat + 0.0215).toFixed(6)), lng: Number((safeZone.lng + 0.015).toFixed(6)) }
    : currentGps;

  if (!effectiveGps) {
    return {
      triggered: false,
      outsideSafeZone: false,
      distanceMeters: null,
      requireGuardianPin: false,
      upliftToHighRisk: false,
      reason: null,
    };
  }

  const distanceMeters = computeDistanceMeters(
    { lat: safeZone.lat, lng: safeZone.lng },
    effectiveGps,
  );
  const outsideSafeZone = distanceMeters > safeZone.radiusMeters;
  const triggered = outsideSafeZone && amountVnd >= GEOFENCE_HIGH_RISK_AMOUNT_VND;

  return {
    triggered,
    outsideSafeZone,
    distanceMeters,
    requireGuardianPin: triggered,
    upliftToHighRisk: triggered,
    reason: triggered
      ? `Giao dịch ${amountVnd.toLocaleString("vi-VN")}đ thực hiện cách "${safeZone.label}" ${distanceMeters.toLocaleString("vi-VN")}m (vượt bán kính an toàn ${safeZone.radiusMeters}m) — nâng rủi ro lên CAO & bắt buộc Mã PIN Người giám hộ.`
      : null,
  };
}

export interface CurfewDecision {
  inCurfewWindow: boolean;
  hourVn: number;
  delaySeconds: number;
  requireBiometric: boolean;
  reason: string | null;
}

/** Lấy giờ theo múi giờ Việt Nam (UTC+7, 0–23). */
export function getVietnamHour(nowMs: number = Date.now()): number {
  const vnMs = nowMs + 7 * 3600 * 1000;
  return new Date(vnMs).getUTCHours();
}

/**
 * Đánh giá Giờ giới nghiêm ban đêm (00:00 – 05:00 sáng theo giờ Việt Nam):
 * Tự động kích hoạt khóa trễ 30 giây suy nghĩ + Xác thực sinh trắc học cho mọi lệnh chuyển tiền.
 */
export function evaluateCurfewTimeLock(input: {
  amountVnd: number;
  nowMs?: number;
  simulateCurfew?: boolean;
}): CurfewDecision {
  const hourVn = getVietnamHour(input.nowMs ?? Date.now());
  const inWindow =
    Boolean(input.simulateCurfew) || (hourVn >= CURFEW_START_HOUR && hourVn < CURFEW_END_HOUR);
  const active = inWindow && input.amountVnd > 0;
  return {
    inCurfewWindow: active,
    hourVn: input.simulateCurfew ? 2 : hourVn,
    delaySeconds: active ? CURFEW_DELAY_SECONDS : 0,
    requireBiometric: active,
    reason: active
      ? `Giao dịch khởi tạo trong Giờ giới nghiêm ban đêm (00:00 – 05:00 sáng) — bắt buộc khóa trễ ${CURFEW_DELAY_SECONDS} giây suy nghĩ & xác thực sinh trắc học.`
      : null,
  };
}

export function setSafeZoneConfig(safeZone: SafeZoneConfig | null): void {
  socStore.setState((prev) => ({
    ...prev,
    safeZone,
    lastKnownGps: safeZone ? { lat: safeZone.lat, lng: safeZone.lng } : prev.lastKnownGps,
  }));
}

export function updateLastKnownGps(gps: GpsCoordinates): void {
  const clean = sanitizeGps(gps);
  if (!clean) return;
  socStore.setState((prev) => ({ ...prev, lastKnownGps: clean }));
}

export function setSimulateOutsideSafeZone(simulateOutsideSafeZone: boolean): void {
  socStore.setState((prev) => ({ ...prev, simulateOutsideSafeZone }));
}

export function setSimulateCurfewHour(simulateCurfewHour: boolean): void {
  socStore.setState((prev) => ({ ...prev, simulateCurfewHour }));
}

// ------------------------------------------------------------------ Live SOC Events & GPS Capture

export function appendSocEvent(
  input: Omit<SocSecurityEvent, "id" | "timestamp"> & { id?: string; timestamp?: string },
): SocSecurityEvent {
  const timestamp = input.timestamp ?? new Date().toISOString();
  const id = input.id ?? `SOC-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const event: SocSecurityEvent = {
    id,
    timestamp,
    kind: input.kind,
    severity: input.severity,
    title: input.title.slice(0, 140),
    detail: input.detail.slice(0, 320),
    amountVnd: input.amountVnd ?? null,
    gps: input.gps ?? null,
    deviceInfo: input.deviceInfo ?? null,
  };
  socStore.setState((prev) => ({
    ...prev,
    events: [event, ...prev.events.filter((e) => e.id !== event.id)].slice(0, MAX_SOC_EVENTS),
  }));
  return event;
}

export function clearSocEvents(): void {
  socStore.setState((prev) => ({ ...prev, events: [] }));
}

/** Lấy thông tin thiết bị rút gọn phục vụ bằng chứng SOS trên SOC. */
export function readDeviceFingerprintSummary(): string {
  if (typeof navigator === "undefined") return "Node/Server Runtime";
  const ua = navigator.userAgent || "Unknown UA";
  const platform = /iPhone|iPad|iPod/i.test(ua)
    ? "iOS"
    : /Android/i.test(ua)
      ? "Android"
      : /Windows/i.test(ua)
        ? "Windows"
        : /Mac/i.test(ua)
          ? "macOS"
          : "Linux/Web";
  const lang = navigator.language || "vi-VN";
  return `${platform} (${lang}) · ${ua.slice(0, 96)}`;
}

/** Yêu cầu tọa độ GPS thật từ trình duyệt (`navigator.geolocation`). */
export function captureBrowserGps(timeoutMs = 5_000): Promise<GpsCoordinates | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords: GpsCoordinates = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracyMeters: Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null,
        };
        updateLastKnownGps(coords);
        resolve(coords);
      },
      () => {
        resolve(socStore.getSnapshot().lastKnownGps);
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 },
    );
  });
}

/**
 * Kích hoạt ngầm Két sắt mồi (Duress PIN) + bắn cảnh báo SOS khẩn cấp kèm tọa độ GPS thật sang `/soc`.
 * Giao diện người dùng tuyệt đối không hiện popup cảnh báo để tránh lộ trước mặt kẻ gian.
 */
export async function triggerDuressSosSilent(): Promise<SocSecurityEvent> {
  const nowIso = new Date().toISOString();
  setDuressActive(true, nowIso);
  const deviceInfo = readDeviceFingerprintSummary();
  const fallbackGps = socStore.getSnapshot().lastKnownGps ?? socStore.getSnapshot().safeZone;

  const initialEvent = appendSocEvent({
    timestamp: nowIso,
    kind: "DURESS_SOS",
    severity: "CRITICAL",
    title: "SOS KHẨN CẤP: Kích hoạt Két sắt mồi (Duress PIN)",
    detail:
      "Người dùng vừa đăng nhập bằng Mã PIN Khẩn cấp (nghi bị khống chế ép chuyển tiền). Đã chuyển sang Ví mồi 350.000đ và khóa ngầm toàn bộ tài khoản ngân hàng thật.",
    amountVnd: DECOY_VAULT_BALANCE_VND,
    gps: fallbackGps ? { lat: fallbackGps.lat, lng: fallbackGps.lng } : null,
    deviceInfo,
  });

  // Lấy GPS chính xác từ phần cứng và cập nhật bổ sung vào bản ghi SOS ngay khi có
  const liveGps = await captureBrowserGps(4_500);
  if (liveGps) {
    socStore.setState((prev) => ({
      ...prev,
      events: prev.events.map((ev) =>
        ev.id === initialEvent.id
          ? {
              ...ev,
              gps: liveGps,
              detail: `${ev.detail} · Tọa độ GPS: ${liveGps.lat}, ${liveGps.lng}${liveGps.accuracyMeters ? ` (±${liveGps.accuracyMeters}m)` : ""}.`,
            }
          : ev,
      ),
    }));
  }
  return initialEvent;
}

// ------------------------------------------------------------------ Panic Lock & Hardware Device Binding

/** Kích hoạt Khóa khẩn cấp 1-chạm (Panic Lock) — đóng băng ngay lập tức toàn bộ luồng chuyển tiền & báo /soc. */
export function activatePanicLock(
  reason = "Người dùng kích hoạt Khóa khẩn cấp 1-chạm (Panic Lock) từ thanh điều hướng.",
): SocSecurityEvent {
  const nowIso = new Date().toISOString();
  const deviceInfo = readDeviceFingerprintSummary();
  const gps = socStore.getSnapshot().lastKnownGps ?? socStore.getSnapshot().safeZone;

  socStore.setState((prev) => ({
    ...prev,
    panicLocked: true,
    panicLockedAt: nowIso,
    panicLockReason: reason.slice(0, 180),
  }));

  return appendSocEvent({
    timestamp: nowIso,
    kind: "PANIC_LOCK",
    severity: "CRITICAL",
    title: "PANIC LOCK: Đã đóng băng khẩn cấp toàn bộ thanh toán",
    detail: reason,
    gps: gps ? { lat: gps.lat, lng: gps.lng } : null,
    deviceInfo,
  });
}

/** Mở khóa sau khi đã xác thực chủ sở hữu (Sinh trắc học + Mã PIN chính chủ). */
export function releasePanicLock(): SocSecurityEvent {
  const nowIso = new Date().toISOString();
  socStore.setState((prev) => ({
    ...prev,
    panicLocked: false,
    panicLockedAt: null,
    panicLockReason: null,
  }));

  return appendSocEvent({
    timestamp: nowIso,
    kind: "PANIC_LOCK",
    severity: "INFO",
    title: "PANIC LOCK: Đã xác thực chính chủ và gỡ đóng băng thanh toán",
    detail: "Chủ tài khoản đã xác thực thành công Sinh trắc học + Mã PIN chính chủ để khôi phục thanh toán.",
    deviceInfo: readDeviceFingerprintSummary(),
  });
}

/** Định danh thiết bị hiện tại thành Thiết bị Tin cậy phần cứng (Hardware Device Binding). */
export function bindTrustedDevice(input: {
  credentialId?: string | null;
  label?: string;
}): TrustedDeviceState {
  const nowIso = new Date().toISOString();
  const deviceSummary = readDeviceFingerprintSummary();
  const deviceId = `DEV-${sha256HexSync(`${deviceSummary}:${input.credentialId ?? "passkey"}`).slice(0, 12).toUpperCase()}`;
  const trustedDevice: TrustedDeviceState = {
    bound: true,
    deviceId,
    label: input.label?.trim() || "Thiết bị đã định danh an toàn",
    credentialId: input.credentialId ?? null,
    boundAt: nowIso,
  };

  socStore.setState((prev) => ({
    ...prev,
    trustedDevice,
  }));

  appendSocEvent({
    timestamp: nowIso,
    kind: "DEVICE_BINDING",
    severity: "INFO",
    title: `Định danh thiết bị phần cứng thành công (${deviceId})`,
    detail: `Đã liên kết khóa phần cứng WebAuthn Passkey cho "${trustedDevice.label}". Các giao dịch giá trị cao trên thiết bị lạ sẽ tự động bị khóa.`,
    deviceInfo: deviceSummary,
  });

  return trustedDevice;
}

export function unbindTrustedDevice(): void {
  const nowIso = new Date().toISOString();
  socStore.setState((prev) => ({
    ...prev,
    trustedDevice: {
      bound: false,
      deviceId: "UNBOUND-DEVICE",
      label: "Thiết bị mới chưa xác thực",
      credentialId: null,
      boundAt: null,
    },
  }));
  appendSocEvent({
    timestamp: nowIso,
    kind: "DEVICE_BINDING",
    severity: "WARNING",
    title: "Đã gỡ định danh Thiết bị Tin cậy",
    detail: "Thiết bị hiện tại trở về trạng thái chưa xác thực; giao dịch lớn sẽ yêu cầu định danh lại.",
    deviceInfo: readDeviceFingerprintSummary(),
  });
}

// ------------------------------------------------------------------ Tier-0: Senior Shield, Remote Guardian & Cloud Sync

export function setSeniorShieldConfig(patch: Partial<SeniorShieldConfig>): void {
  const nowIso = new Date().toISOString();
  socStore.setState((prev) => ({
    ...prev,
    seniorShield: {
      ...prev.seniorShield,
      ...patch,
      maxStrangerTransferVnd:
        typeof patch.maxStrangerTransferVnd === "number" && Number.isFinite(patch.maxStrangerTransferVnd)
          ? Math.max(500_000, Math.min(50_000_000, Math.round(patch.maxStrangerTransferVnd)))
          : prev.seniorShield.maxStrangerTransferVnd,
    },
  }));
  if (typeof patch.enabled === "boolean") {
    appendSocEvent({
      timestamp: nowIso,
      kind: "REMOTE_GUARDIAN",
      severity: "INFO",
      title: patch.enabled
        ? "Đã bật Chế độ Bảo vệ Người cao tuổi (Senior Shield)"
        : "Đã tắt Chế độ Bảo vệ Người cao tuổi (Senior Shield)",
      detail: patch.enabled
        ? "Khóa cứng chuyển tiền cho người nhận lần đầu vượt ngưỡng Senior Shield và bật hướng dẫn giọng nói tiếng Việt."
        : "Trở về chế độ tiêu chuẩn.",
    });
  }
}

export function setRemoteGuardianConfig(patch: Partial<RemoteGuardianConfig>): void {
  socStore.setState((prev) => ({
    ...prev,
    remoteGuardian: {
      ...prev.remoteGuardian,
      ...patch,
    },
  }));
}

export function setCloudSyncState(patch: Partial<CloudSyncState>): void {
  socStore.setState((prev) => ({
    ...prev,
    cloudSync: {
      ...prev.cloudSync,
      ...patch,
    },
  }));
}

export interface CloudSecurityEnvelope {
  panicLocked: boolean;
  panicLockedAt: string | null;
  panicLockReason: string | null;
  seniorShield: SeniorShieldConfig;
  events: SocSecurityEvent[];
  updatedAt: string;
}

/** Trộn bản ghi bảo mật từ đám mây (Cross-Device Sync): nếu thiết bị khác bật Panic Lock → thiết bị này khóa tức thì! */
export function applyCloudSecurityEnvelope(envelope: CloudSecurityEnvelope, mode: "cloud-redis" | "local-only"): void {
  socStore.setState((prev) => {
    const seen = new Set(prev.events.map((e) => e.id));
    const mergedEvents = [
      ...prev.events,
      ...envelope.events.filter((e) => !seen.has(e.id)),
    ]
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
      .slice(0, MAX_SOC_EVENTS);

    // Ưu tiên đồng bộ trạng thái Panic Lock mới hơn từ đám mây
    const remotePanicNewer =
      envelope.panicLocked &&
      (!prev.panicLocked ||
        (envelope.panicLockedAt && (!prev.panicLockedAt || envelope.panicLockedAt > prev.panicLockedAt)));

    return {
      ...prev,
      panicLocked: remotePanicNewer ? true : prev.panicLocked,
      panicLockedAt: remotePanicNewer ? envelope.panicLockedAt : prev.panicLockedAt,
      panicLockReason: remotePanicNewer
        ? envelope.panicLockReason ?? "Đồng bộ Khóa khẩn cấp (Panic Lock) từ thiết bị khác qua Đám mây."
        : prev.panicLockReason,
      seniorShield: envelope.seniorShield ?? prev.seniorShield,
      cloudSync: {
        ...prev.cloudSync,
        lastSyncedAt: envelope.updatedAt,
        mode,
      },
      events: mergedEvents,
    };
  });
}
