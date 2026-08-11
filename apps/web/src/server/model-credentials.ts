import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { EncryptedSecret } from "./rooms/types";

const globalKey = globalThis as typeof globalThis & { __arenaEphemeralModelKey?: Buffer };

function decodeConfiguredKey(value: string): Buffer {
  const decoded = Buffer.from(value, "base64url");
  if (decoded.length !== 32) {
    throw new Error("MODEL_CREDENTIALS_KEY 必须是 32 字节的 Base64URL 密钥");
  }
  return decoded;
}

function encryptionKey(): Buffer {
  if (process.env.MODEL_CREDENTIALS_KEY) return decodeConfiguredKey(process.env.MODEL_CREDENTIALS_KEY);
  if (process.env.NODE_ENV === "production") {
    throw new Error("服务器尚未配置模型凭据加密密钥");
  }
  globalKey.__arenaEphemeralModelKey ??= randomBytes(32);
  return globalKey.__arenaEphemeralModelKey;
}

function additionalData(roomId: string, seatId: number): Buffer {
  return Buffer.from(`ai-game-arena:${roomId}:seat:${seatId}`, "utf8");
}

function seriesAdditionalData(seriesId: string, entrantId: string): Buffer {
  return Buffer.from(`ai-game-arena:${seriesId}:entrant:${entrantId}`, "utf8");
}

function encryptSecret(value: string, additionalDataValue: Buffer): EncryptedSecret {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(additionalDataValue);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return {
    version: 1,
    iv: iv.toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
    authTag: cipher.getAuthTag().toString("base64url"),
  };
}

function decryptSecret(secret: EncryptedSecret, additionalDataValue: Buffer): string {
  if (secret.version !== 1) throw new Error("不支持的模型凭据版本");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(secret.iv, "base64url"));
  decipher.setAAD(additionalDataValue);
  decipher.setAuthTag(Buffer.from(secret.authTag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(secret.ciphertext, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

export function encryptApiKey(apiKey: string, roomId: string, seatId: number): EncryptedSecret {
  return encryptSecret(apiKey, additionalData(roomId, seatId));
}

export function decryptApiKey(secret: EncryptedSecret, roomId: string, seatId: number): string {
  return decryptSecret(secret, additionalData(roomId, seatId));
}

export function encryptSeriesApiKey(apiKey: string, seriesId: string, entrantId: string): EncryptedSecret {
  return encryptSecret(apiKey, seriesAdditionalData(seriesId, entrantId));
}

export function decryptSeriesApiKey(secret: EncryptedSecret, seriesId: string, entrantId: string): string {
  return decryptSecret(secret, seriesAdditionalData(seriesId, entrantId));
}
