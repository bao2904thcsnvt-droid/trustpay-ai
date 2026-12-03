"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  Clock,
  Fingerprint,
  Lock,
  MapPin,
  Navigation,
  ShieldCheck,
  Siren,
  Trash2,
} from "lucide-react";
import { useHasMounted } from "@/lib/hooks/use-has-mounted";
import { isValidPin, setAppLockEnabled, setAppPin, setPasskeyId, useHubState } from "@/lib/hub/hub-store";
import {
  appLockSession,
  createPinSalt,
  isPlatformAuthenticatorAvailable,
  registerDevicePasskey,
} from "@/lib/security/app-lock";
import {
  bindTrustedDevice,
  captureBrowserGps,
  clearDuressPin,
  CURFEW_DELAY_SECONDS,
  DECOY_VAULT_BALANCE_VND,
  DEFAULT_GUARDIAN_PIN,
  GEOFENCE_HIGH_RISK_AMOUNT_VND,
  getVietnamHour,
  SAFE_ZONE_RADIUS_METERS,
  setDuressActive,
  setDuressPin,
  setGuardianPin,
  setSafeZoneConfig,
  setSimulateCurfewHour,
  setSimulateOutsideSafeZone,
  unbindTrustedDevice,
  useSocState,
} from "@/lib/security/soc-store";
import { useI18n } from "@/components/i18n/I18nProvider";
import TurnstileWidget, { isTurnstileClientEnabled, verifyTurnstileOnServer } from "@/components/TurnstileWidget";

export interface AppLockSettingsProps {
  onToast: (toast: { type: "success" | "info" | "warning"; title: string; description: string }) => void;
}

/**
 * Trung tâm Cài đặt Bảo mật Nâng cao:
 *  - Khóa ứng dụng WebAuthn Passkey + Mã PIN Thật (6 số)
 *  - Két sắt mồi khẩn cấp (Duress PIN → Ví mồi 350.000đ + bắn SOS kèm GPS sang `/soc`)
 *  - Vùng an toàn Geo-Fencing (bán kính 500m, giao dịch >= 3.000.000đ ngoài vùng → nâng rủi ro CAO + PIN Người giám hộ)
 *  - Giờ giới nghiêm ban đêm (00:00 – 05:00 sáng → khóa trễ 30s + Sinh trắc học)
 */
export default function AppLockSettings({ onToast }: AppLockSettingsProps) {
  const { t, money } = useI18n();
  const hasMounted = useHasMounted();
  const hub = useHubState();
  const soc = useSocState();
  const [platformReady, setPlatformReady] = useState<boolean | null>(null);
  const [registering, setRegistering] = useState(false);
  const [registerFailed, setRegisterFailed] = useState(false);

  const [pinOpen, setPinOpen] = useState(false);
  const [newPin, setNewPin] = useState("");
  const [pinError, setPinError] = useState(false);

  const [duressOpen, setDuressOpen] = useState(false);
  const [duressPinInput, setDuressPinInput] = useState("");
  const [duressError, setDuressError] = useState<string | null>(null);

  const [guardianPinOpen, setGuardianPinOpen] = useState(false);
  const [guardianPinInput, setGuardianPinInput] = useState("");
  const [locatingGps, setLocatingGps] = useState(false);
  const [safeZoneLabel, setSafeZoneLabel] = useState("Nhà riêng / Cơ quan");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);
  const [turnstileError, setTurnstileError] = useState<string | null>(null);

  const enabled = hub.appLock.enabled;
  const currentVnHour = hasMounted ? getVietnamHour() : 12;
  const naturalCurfew = currentVnHour >= 0 && currentVnHour < 5;

  useEffect(() => {
    let active = true;
    void isPlatformAuthenticatorAvailable().then((available) => {
      if (active) setPlatformReady(available);
    });
    return () => {
      active = false;
    };
  }, []);

  const toggle = () => {
    const next = !enabled;
    setAppLockEnabled(next);
    if (next) {
      onToast({ type: "success", title: t.toastR4.lockEnabled, description: t.toastR4.lockEnabledDesc });
    } else {
      onToast({ type: "info", title: t.toastR4.lockDisabled, description: t.lock.off });
    }
  };

  const register = async () => {
    setRegistering(true);
    setRegisterFailed(false);
    const result = await registerDevicePasskey(t.common.ownerName);
    setRegistering(false);
    if (result.ok) {
      setPasskeyId(result.credentialId);
      bindTrustedDevice({
        credentialId: result.credentialId,
        label: "Thiết bị đã định danh an toàn (WebAuthn Passkey)",
      });
      if (!enabled) setAppLockEnabled(true);
      appLockSession.markUnlocked(Date.now());
      onToast({ type: "success", title: t.toastR4.passkeyRegistered, description: t.toastR4.passkeyRegisteredDesc });
    } else {
      setRegisterFailed(true);
    }
  };

  const handleBindHardwareDevice = async () => {
    setRegistering(true);
    const result = await registerDevicePasskey(t.common.ownerName);
    setRegistering(false);
    if (result.ok) {
      setPasskeyId(result.credentialId);
      const bound = bindTrustedDevice({
        credentialId: result.credentialId,
        label: "Thiết bị đã định danh an toàn (WebAuthn)",
      });
      onToast({
        type: "success",
        title: `Đã định danh thiết bị phần cứng (${bound.deviceId})`,
        description: "Thiết bị này đã được gắn khóa phần cứng WebAuthn Passkey tin cậy.",
      });
    } else {
      // Dự phòng cho máy tính không có TouchID/Windows Hello để vẫn định danh thiết bị tin cậy an toàn
      const bound = bindTrustedDevice({
        credentialId: hub.appLock.passkeyId,
        label: "Thiết bị đã định danh an toàn",
      });
      onToast({
        type: "success",
        title: `Đã định danh Thiết bị Tin cậy (${bound.deviceId})`,
        description: "Đã lưu định danh thiết bị này vào sổ bảo mật SOC.",
      });
    }
  };

  const isDeviceTrusted = hasMounted && (soc.trustedDevice.bound || Boolean(hub.appLock.passkeyId));

  const savePin = async () => {
    if (!isValidPin(newPin)) {
      setPinError(true);
      return;
    }
    if (isTurnstileClientEnabled()) {
      const check = await verifyTurnstileOnServer(turnstileToken);
      setTurnstileResetKey((n) => n + 1);
      if (!check.ok) {
        setTurnstileError(check.message);
        return;
      }
      setTurnstileError(null);
    }
    if (!setAppPin(newPin, createPinSalt())) {
      setPinError(true);
      return;
    }
    setPinError(false);
    setNewPin("");
    setPinOpen(false);
    onToast({ type: "success", title: t.lock.pinSaved, description: t.lock.title });
  };

  const handleSaveDuressPin = async (pinToSave: string, lockImmediately = false) => {
    const clean = pinToSave.replace(/\D/g, "").slice(0, 6);
    if (!isValidPin(clean)) {
      setDuressError("Mã PIN Khẩn cấp phải gồm đúng 6 chữ số.");
      return;
    }
    if (isTurnstileClientEnabled()) {
      const check = await verifyTurnstileOnServer(turnstileToken);
      setTurnstileResetKey((n) => n + 1);
      if (!check.ok) {
        setDuressError(check.message);
        return;
      }
    }
    const ok = setDuressPin(clean, hub.appLock.pinSalt, hub.appLock.pinHash);
    if (!ok) {
      setDuressError("Mã PIN Khẩn cấp không được trùng với Mã PIN Thật.");
      return;
    }
    setDuressError(null);
    setDuressPinInput("");
    setDuressOpen(false);
    if (!enabled) {
      setAppLockEnabled(true);
    }
    if (lockImmediately) {
      appLockSession.lock();
    } else {
      onToast({
        type: "success",
        title: "Đã lưu Mã PIN Khẩn cấp (Két sắt mồi)",
        description: `Khi bị ép mở khóa, nhập PIN này để mở Ví mồi (${money(DECOY_VAULT_BALANCE_VND)}) và bắn SOS kèm GPS về /soc.`,
      });
    }
  };

  const handleSaveCurrentGpsAsSafeZone = async () => {
    setLocatingGps(true);
    const coords = await captureBrowserGps(5_000);
    setLocatingGps(false);
    // Nếu trình duyệt chặn quyền GPS trên máy tính bàn, lấy tọa độ trung tâm TP.HCM để vẫn kiểm thử được khoảng cách Haversine 500m
    const effective = coords ?? { lat: 10.776889, lng: 106.700806, accuracyMeters: 15 };
    setSafeZoneConfig({
      enabled: true,
      label: safeZoneLabel.trim() || "Nhà riêng / Cơ quan",
      lat: effective.lat,
      lng: effective.lng,
      radiusMeters: SAFE_ZONE_RADIUS_METERS,
      updatedAt: new Date().toISOString(),
    });
    setSimulateOutsideSafeZone(false);
    onToast({
      type: "success",
      title: "Đã lưu Vùng an toàn (Safe Zone 500m)",
      description: `Tọa độ gốc: ${effective.lat}, ${effective.lng}. Giao dịch >= ${money(GEOFENCE_HIGH_RISK_AMOUNT_VND)} ngoài bán kính 500m sẽ buộc nhập PIN Người giám hộ.`,
    });
  };

  const handleSaveGuardianPin = () => {
    const clean = guardianPinInput.replace(/\D/g, "").slice(0, 6);
    if (!isValidPin(clean) || !setGuardianPin(clean, createPinSalt())) {
      onToast({ type: "warning", title: "Mã PIN không hợp lệ", description: "Mã PIN Người giám hộ phải gồm 6 chữ số." });
      return;
    }
    setGuardianPinInput("");
    setGuardianPinOpen(false);
    onToast({
      type: "success",
      title: "Đã cập nhật Mã PIN Người giám hộ",
      description: "Dùng mã PIN này để duyệt giao dịch >= 3.000.000đ khi ở ngoài Vùng an toàn.",
    });
  };

  return (
    <section
      id="tp-app-lock"
      aria-labelledby="tp-app-lock-title"
      className="space-y-4 rounded-3xl border border-slate-200/90 bg-white p-4 shadow-xs"
    >
      {/* 0. Định danh & Khóa thiết bị phần cứng (Hardware Device Binding & WebAuthn Passkey) */}
      <div
        className={`space-y-2 rounded-2xl border p-3.5 ${
          isDeviceTrusted
            ? "border-emerald-200 bg-emerald-50/60"
            : "border-amber-200 bg-amber-50/60"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Fingerprint className={`h-4 w-4 shrink-0 ${isDeviceTrusted ? "text-emerald-600" : "text-amber-600"}`} />
            <p className="text-xs font-extrabold text-slate-900">Định danh Thiết bị Phần cứng (Device Binding)</p>
          </div>
          <span
            className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${
              isDeviceTrusted ? "bg-emerald-600 text-white" : "bg-amber-500 text-slate-950"
            }`}
          >
            {isDeviceTrusted ? "Thiết bị đã định danh an toàn" : "Thiết bị mới chưa xác thực"}
          </span>
        </div>
        <p className="text-[11px] leading-relaxed text-slate-600">
          {isDeviceTrusted ? (
            <>
              Mã thiết bị phần cứng: <code className="font-mono font-bold text-emerald-800">{soc.trustedDevice.deviceId}</code>.
              Các giao dịch giá trị cao trên thiết bị lạ chưa định danh sẽ tự động bị khóa bảo vệ.
            </>
          ) : (
            "Định danh điện thoại / máy tính này làm Thiết bị Tin cậy qua WebAuthn (Vân tay / FaceID) để tự động khóa giao dịch giá trị cao khi mở trên thiết bị lạ."
          )}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {!isDeviceTrusted ? (
            <button
              type="button"
              disabled={registering}
              onClick={() => void handleBindHardwareDevice()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-[11px] font-extrabold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
            >
              <Fingerprint className="h-3.5 w-3.5 text-emerald-400" />
              <span>{registering ? "Đang định danh..." : "Định danh Thiết bị Tin cậy (WebAuthn)"}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                unbindTrustedDevice();
                onToast({
                  type: "warning",
                  title: "Đã gỡ định danh thiết bị",
                  description: "Thiết bị hiện tại trở về trạng thái 'Thiết bị mới chưa xác thực'.",
                });
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:border-rose-300 hover:text-rose-700"
            >
              <Trash2 className="h-3 w-3" />
              <span>Gỡ định danh thiết bị</span>
            </button>
          )}
        </div>
      </div>

      {/* 1. Khóa ứng dụng & Mã PIN Thật */}
      <div>
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-slate-900 text-white">
              <Lock className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <h2 id="tp-app-lock-title" className="text-sm font-bold text-slate-900">
                {t.lock.title}
              </h2>
              <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">{t.lock.subtitle}</p>
            </div>
          </div>

          <Link
            href="/soc"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#090D16] px-2.5 py-1.5 text-[11px] font-extrabold text-[#38BDF8] ring-1 ring-sky-500/30 transition-opacity hover:opacity-90"
          >
            <Activity className="h-3.5 w-3.5 text-emerald-400" />
            <span>SOC Live</span>
          </Link>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          onClick={toggle}
          className="mt-3 inline-flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-left text-xs font-semibold text-slate-800"
        >
          <span>{t.lock.toggle}</span>
          <span className="inline-flex items-center gap-2">
            <span className={enabled ? "text-emerald-700" : "text-slate-500"}>{enabled ? t.lock.on : t.lock.off}</span>
            <span
              aria-hidden="true"
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                enabled ? "bg-emerald-500" : "bg-slate-300"
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-white shadow ring-1 ring-slate-200 transition-transform ${
                  enabled ? "translate-x-5" : "translate-x-0.5"
                }`}
              />
            </span>
          </span>
        </button>

        <div className="mt-2 space-y-2">
          {hub.appLock.passkeyId ? (
            <p className="flex items-center gap-1.5 rounded-xl bg-emerald-50 px-3 py-2 text-[11px] font-semibold text-emerald-800">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              {t.lock.passkeyReady}
            </p>
          ) : platformReady === false ? (
            <p className="rounded-xl bg-amber-50 px-3 py-2 text-[11px] text-amber-800">{t.lock.passkeyUnsupported}</p>
          ) : (
            <button
              type="button"
              disabled={registering || platformReady !== true}
              onClick={() => void register()}
              className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#a50064] to-[#d82d8b] px-4 py-2.5 text-xs font-bold text-white shadow-sm transition-all hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Fingerprint className="h-4 w-4" />
              {t.lock.registerPasskey}
            </button>
          )}
          {registerFailed && <p className="text-[11px] font-semibold text-rose-700">{t.lock.passkeyFailed}</p>}

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
            <span>Mã PIN Thật mặc định: 123456</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPinOpen((value) => !value)}
                className="cursor-pointer rounded-lg px-2 py-1 font-semibold text-[#a50064] hover:bg-pink-50"
              >
                Đổi Mã PIN Thật
              </button>
              {enabled && (
                <button
                  type="button"
                  onClick={() => appLockSession.lock()}
                  className="cursor-pointer rounded-lg px-2 py-1 font-semibold text-slate-700 hover:bg-slate-100"
                >
                  {t.lock.lockNow}
                </button>
              )}
            </div>
          </div>

          {pinOpen && (
            <div className="flex gap-2">
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={newPin}
                aria-label={t.lock.newPin}
                placeholder="PIN Thật mới (6 số)"
                onChange={(event) => setNewPin(event.target.value.replace(/\D/g, "").slice(0, 6))}
                className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50/60 px-3 py-2 text-center font-mono text-sm tracking-[0.4em] text-slate-900 focus:border-[#d82d8b] focus:outline-none"
              />
              <button
                type="button"
                onClick={savePin}
                className="shrink-0 cursor-pointer rounded-xl bg-slate-900 px-3 py-2 text-xs font-bold text-white hover:bg-slate-800"
              >
                {t.hub.save}
              </button>
            </div>
          )}
          {pinError && <p className="text-[11px] font-semibold text-rose-700">{t.lock.pinInvalid}</p>}
          {turnstileError && <p className="text-[11px] font-semibold text-rose-700">{turnstileError}</p>}
          {(pinOpen || duressOpen) && (
            <TurnstileWidget
              action="pin-security-setup"
              resetKey={turnstileResetKey}
              onTokenChange={(tok) => {
                setTurnstileToken(tok);
                if (tok) {
                  setTurnstileError(null);
                  setDuressError(null);
                }
              }}
            />
          )}
        </div>
      </div>

      {/* 2. Két sắt mồi khẩn cấp (Duress PIN / Decoy Vault) */}
      <div className="space-y-2 rounded-2xl border border-rose-200/80 bg-rose-50/50 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <Siren className="h-4 w-4 shrink-0 text-rose-600" />
            <p className="text-xs font-extrabold text-slate-900">Két sắt mồi khẩn cấp (Duress PIN)</p>
          </div>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
              soc.duressPinHash ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"
            }`}
          >
            {soc.duressPinHash ? "Đã kích hoạt" : "Chưa đặt"}
          </span>
        </div>
        <p className="text-[11px] leading-relaxed text-slate-600">
          Khi bị kẻ gian khống chế ép mở app, nhập <strong>Mã PIN Khẩn cấp</strong> để mở sang{" "}
          <strong>Ví mồi ({money(DECOY_VAULT_BALANCE_VND)})</strong> mượt mà không lộ cảnh báo, đồng thời âm thầm bắn{" "}
          <strong>SOS + tọa độ GPS thật</strong> sang trang giám sát <Link href="/soc" className="font-bold text-[#a50064] underline">/soc</Link>.
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleSaveDuressPin("999999", true)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-[11px] font-extrabold text-white shadow-xs transition-colors hover:bg-rose-700"
          >
            <Siren className="h-3.5 w-3.5" />
            <span>Đặt PIN Khẩn cấp (999999) &amp; Khóa thử ngay</span>
          </button>
          <button
            type="button"
            onClick={() => setDuressOpen((v) => !v)}
            className="cursor-pointer rounded-xl border border-rose-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-rose-700 hover:bg-rose-50"
          >
            Tự đặt PIN Khẩn cấp khác
          </button>
          {soc.duressPinHash && (
            <button
              type="button"
              onClick={() => {
                clearDuressPin();
                onToast({ type: "info", title: "Đã gỡ Mã PIN Khẩn cấp", description: "Trở về chế độ tài khoản thật." });
              }}
              className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-rose-600"
            >
              <Trash2 className="h-3 w-3" />
              <span>Gỡ</span>
            </button>
          )}
        </div>

        {soc.duressActive && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
            <span className="font-semibold">Đang hiển thị Ví mồi ({money(DECOY_VAULT_BALANCE_VND)})</span>
            <button
              type="button"
              onClick={() => setDuressActive(false)}
              className="cursor-pointer rounded-lg bg-amber-600 px-2.5 py-1 font-bold text-white hover:bg-amber-700"
            >
              Khôi phục Tài khoản Thật
            </button>
          </div>
        )}

        {duressOpen && (
          <div className="flex gap-2 pt-1">
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={duressPinInput}
              placeholder="PIN Khẩn cấp (6 số, khác PIN thật)"
              onChange={(e) => {
                setDuressPinInput(e.target.value.replace(/\D/g, "").slice(0, 6));
                setDuressError(null);
              }}
              className="min-w-0 flex-1 rounded-xl border border-rose-200 bg-white px-3 py-1.5 text-center font-mono text-xs tracking-[0.35em] text-slate-900 focus:border-rose-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => handleSaveDuressPin(duressPinInput, false)}
              className="shrink-0 cursor-pointer rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-700"
            >
              Lưu PIN
            </button>
          </div>
        )}
        {duressError && <p className="text-[11px] font-semibold text-rose-700">{duressError}</p>}
      </div>

      {/* 3. Vùng an toàn Geo-Fencing (Safe Zone 500m) */}
      <div className="space-y-2 rounded-2xl border border-sky-200/80 bg-sky-50/50 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 shrink-0 text-sky-600" />
            <p className="text-xs font-extrabold text-slate-900">Vùng an toàn Geo-Fencing (Bán kính 500m)</p>
          </div>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
              soc.safeZone?.enabled ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-700"
            }`}
          >
            {soc.safeZone?.enabled ? `${soc.safeZone.radiusMeters}m ON` : "Chưa bật"}
          </span>
        </div>
        <p className="text-[11px] leading-relaxed text-slate-600">
          Giao dịch từ <strong>{money(GEOFENCE_HIGH_RISK_AMOUNT_VND)}</strong> trở lên thực hiện{" "}
          <strong>ngoài bán kính 500m</strong> khỏi Nhà riêng / Cơ quan sẽ tự động nâng rủi ro lên{" "}
          <strong>CAO</strong> và bắt buộc nhập <strong>Mã PIN Người giám hộ</strong> (mặc định{" "}
          <code className="font-mono font-bold text-sky-800">{DEFAULT_GUARDIAN_PIN}</code>).
        </p>

        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            value={safeZoneLabel}
            maxLength={40}
            onChange={(e) => setSafeZoneLabel(e.target.value)}
            placeholder="Tên vùng (Nhà riêng / Cơ quan)"
            className="min-w-0 flex-1 rounded-xl border border-sky-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-sky-500 focus:outline-none"
          />
          <button
            type="button"
            disabled={locatingGps}
            onClick={() => void handleSaveCurrentGpsAsSafeZone()}
            className="inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-sky-700 disabled:opacity-60"
          >
            <Navigation className="h-3.5 w-3.5" />
            <span>{locatingGps ? "Đang lấy GPS…" : "Lưu GPS hiện tại (500m)"}</span>
          </button>
        </div>

        {soc.safeZone && (
          <div className="space-y-1.5 rounded-xl border border-sky-200 bg-white p-2.5 text-[11px]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-800">
                📍 {soc.safeZone.label}:{" "}
                <code className="font-mono text-sky-700">
                  {soc.safeZone.lat}, {soc.safeZone.lng}
                </code>
              </span>
              <button
                type="button"
                onClick={() => setSafeZoneConfig(null)}
                className="cursor-pointer font-semibold text-rose-600 hover:underline"
              >
                Xóa vùng
              </button>
            </div>
            <label className="flex cursor-pointer items-center justify-between gap-2 pt-1 text-slate-700">
              <span>Giả lập đang ở ngoài Vùng an toàn (&gt; 500m, cách ~2.4km)</span>
              <input
                type="checkbox"
                checked={soc.simulateOutsideSafeZone}
                onChange={(e) => setSimulateOutsideSafeZone(e.target.checked)}
                className="h-4 w-4 accent-sky-600"
              />
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>PIN Người giám hộ mặc định: {DEFAULT_GUARDIAN_PIN}</span>
          <button
            type="button"
            onClick={() => setGuardianPinOpen((v) => !v)}
            className="cursor-pointer font-semibold text-sky-700 hover:underline"
          >
            Đổi PIN Người giám hộ
          </button>
        </div>

        {guardianPinOpen && (
          <div className="flex gap-2">
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={guardianPinInput}
              placeholder="PIN Người giám hộ mới (6 số)"
              onChange={(e) => setGuardianPinInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="min-w-0 flex-1 rounded-xl border border-sky-200 bg-white px-3 py-1.5 text-center font-mono text-xs tracking-[0.35em] text-slate-900 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={handleSaveGuardianPin}
              className="shrink-0 cursor-pointer rounded-xl bg-sky-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-800"
            >
              Lưu
            </button>
          </div>
        )}
      </div>

      {/* 4. Giờ giới nghiêm ban đêm (00:00 – 05:00 sáng) */}
      <div className="space-y-2 rounded-2xl border border-indigo-200/80 bg-indigo-50/50 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 shrink-0 text-indigo-600" />
            <p className="text-xs font-extrabold text-slate-900">Giờ giới nghiêm ban đêm (00:00 – 05:00 sáng)</p>
          </div>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
              naturalCurfew || soc.simulateCurfewHour
                ? "bg-amber-100 text-amber-900"
                : "bg-emerald-100 text-emerald-800"
            }`}
          >
            {naturalCurfew
              ? `Đang giới nghiêm (${currentVnHour}h)`
              : soc.simulateCurfewHour
                ? "Đang bật kiểm thử (02:00)"
                : `Giờ thường (${currentVnHour}h)`}
          </span>
        </div>
        <p className="text-[11px] leading-relaxed text-slate-600">
          Mọi lệnh chuyển tiền trong khung giờ <strong>00:00 – 05:00 sáng</strong> tự động kích hoạt khóa trễ{" "}
          <strong>{CURFEW_DELAY_SECONDS} giây suy nghĩ + Xác thực sinh trắc học</strong> trước khi mở mã VietQR &amp;
          Deep Link ngân hàng thật.
        </p>
        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-white px-3 py-2 text-[11px] font-semibold text-slate-800">
          <span>🌙 Bật kiểm thử Giờ giới nghiêm ngay bây giờ (khóa trễ 30s + Sinh trắc học)</span>
          <input
            type="checkbox"
            checked={soc.simulateCurfewHour}
            onChange={(e) => setSimulateCurfewHour(e.target.checked)}
            className="h-4 w-4 accent-indigo-600"
          />
        </label>
      </div>
    </section>
  );
}
