/**
 * TrustPay AI — APEX 2: Zero-Knowledge End-to-End Encrypted Cloud Vault (AES-256-GCM + PBKDF2)
 * Toàn bộ dữ liệu bảo mật (Panic Lock, Senior Shield, Nhật ký SOC) được mã hóa đầu-cuối
 * bằng Web Crypto API (`AES-256-GCM`, khóa 256-bit sinh từ PBKDF2-SHA256 100.000 vòng)
 * ngay trên thiết bị người dùng trước khi rời trình duyệt lên Upstash Redis.
 * → Ngay cả máy chủ hay quản trị viên cơ sở dữ liệu cũng KHÔNG thể đọc được nội dung.
 */

export const E2EE_VAULT_VERSION = "TP-E2EE-AES256GCM-V1" as const;
const PBKDF2_ITERATIONS = 100_000;

export interface EncryptedVaultBlob {
  version: typeof E2EE_VAULT_VERSION;
  alg: "AES-256-GCM";
  kdf: "PBKDF2-SHA256-100K";
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
  encryptedAt: string;
}

function getSubtleCrypto(): SubtleCrypto {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || !cryptoObj.subtle) {
    throw new Error("Trình duyệt/môi trường không hỗ trợ Web Crypto API (AES-256-GCM).");
  }
  return cryptoObj.subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  if (typeof Buffer !== "undefined") {
    const buf = Buffer.from(b64, "base64");
    const ab = new ArrayBuffer(buf.length);
    const out = new Uint8Array(ab);
    out.set(buf);
    return out;
  }
  const bin = atob(b64);
  const ab = new ArrayBuffer(bin.length);
  const out = new Uint8Array(ab);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function deriveAes256Key(passphrase: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const subtle = getSubtleCrypto();
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey("raw", enc.encode(passphrase), { name: "PBKDF2" }, false, ["deriveKey"]);
  return subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export function isEncryptedVaultBlob(value: unknown): value is EncryptedVaultBlob {
  if (typeof value !== "object" || value === null) return false;
  const rec = value as Record<string, unknown>;
  return (
    rec.version === E2EE_VAULT_VERSION &&
    rec.alg === "AES-256-GCM" &&
    typeof rec.saltB64 === "string" &&
    typeof rec.ivB64 === "string" &&
    typeof rec.ciphertextB64 === "string"
  );
}

/** Mã hóa dữ liệu JSON thành gói AES-256-GCM Zero-Knowledge. */
export async function encryptVaultPayload<T>(payload: T, passphrase: string): Promise<EncryptedVaultBlob> {
  const cleanPass = passphrase.trim();
  if (cleanPass.length < 8) {
    throw new Error("Mã Két Đồng Bộ E2EE phải có tối thiểu 8 ký tự.");
  }
  const subtle = getSubtleCrypto();
  const salt = new Uint8Array(new ArrayBuffer(16));
  const iv = new Uint8Array(new ArrayBuffer(12));
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);

  const key = await deriveAes256Key(cleanPass, salt);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const cipherBuffer = await subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);

  return {
    version: E2EE_VAULT_VERSION,
    alg: "AES-256-GCM",
    kdf: "PBKDF2-SHA256-100K",
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(cipherBuffer)),
    encryptedAt: new Date().toISOString(),
  };
}

/** Giải mã gói AES-256-GCM Zero-Knowledge — tự động báo lỗi nếu sai mật khẩu hoặc dữ liệu bị sửa dù chỉ 1 bit. */
export async function decryptVaultPayload<T>(blob: EncryptedVaultBlob, passphrase: string): Promise<T> {
  const cleanPass = passphrase.trim();
  if (!isEncryptedVaultBlob(blob)) {
    throw new Error("Gói dữ liệu E2EE không đúng định dạng AES-256-GCM.");
  }
  const subtle = getSubtleCrypto();
  const salt = base64ToBytes(blob.saltB64);
  const iv = base64ToBytes(blob.ivB64);
  const ciphertext = base64ToBytes(blob.ciphertextB64);

  const key = await deriveAes256Key(cleanPass, salt);
  const plainBuffer = await subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
  const decoded = new TextDecoder().decode(plainBuffer);
  return JSON.parse(decoded) as T;
}
