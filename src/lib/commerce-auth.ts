import { z } from "zod";

const encoder = new TextEncoder();

export const SESSION_COOKIE_NAME = "cc_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;

const sessionPayloadSchema = z.object({
  exp: z.number().finite(),
  sub: z.string().min(1),
});

export const getAuthCredentials = () => ({
  password: process.env.COMMERCE_AUTH_PASSWORD?.trim() ?? "",
  username: process.env.COMMERCE_AUTH_USER?.trim() || "admin",
});

const getSigningSecret = () => {
  const explicit = process.env.COMMERCE_AUTH_SECRET?.trim();
  if (explicit) {
    return explicit;
  }
  const { username, password } = getAuthCredentials();
  if (!password) {
    throw new Error("COMMERCE_AUTH_PASSWORD is required");
  }
  return `commercecanvas-session-v1:${username}:${password}`;
};

const toBase64Url = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
};

const fromBase64Url = (input: string) => {
  const padded = input
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(input.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.codePointAt(i) ?? 0;
  }
  return bytes;
};

const sign = async (payloadB64: string) => {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(getSigningSecret()),
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payloadB64));
  return toBase64Url(new Uint8Array(signature));
};

const constantTimeEqual = (a: string, b: string) => {
  if (a.length !== b.length) {
    return false;
  }
  let mismatches = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (a.codePointAt(i) !== b.codePointAt(i)) {
      mismatches += 1;
    }
  }
  return mismatches === 0;
};

export const verifyCredentials = (username: string, password: string) => {
  const expected = getAuthCredentials();
  return (
    expected.password.length > 0 &&
    constantTimeEqual(username.trim(), expected.username) &&
    constantTimeEqual(password, expected.password)
  );
};

export const createSessionToken = async (username: string) => {
  const payload = JSON.stringify({
    exp: Date.now() + SESSION_TTL_SECONDS * 1000,
    sub: username,
  });
  const payloadB64 = toBase64Url(encoder.encode(payload));
  const sig = await sign(payloadB64);
  return `${payloadB64}.${sig}`;
};

export const verifySessionToken = async (
  token: string | undefined,
): Promise<{ sub: string } | null> => {
  if (!token) {
    return null;
  }
  const parts = token.split(".");
  if (parts.length !== 2) {
    return null;
  }
  const [payloadB64, sig] = parts;
  if (!payloadB64 || !sig) {
    return null;
  }
  try {
    const expectedSig = await sign(payloadB64);
    if (!constantTimeEqual(sig, expectedSig)) {
      return null;
    }
    const decoded = new TextDecoder().decode(fromBase64Url(payloadB64));
    const parsed = sessionPayloadSchema.safeParse(JSON.parse(decoded));
    if (!parsed.success || parsed.data.exp <= Date.now()) {
      return null;
    }
    return { sub: parsed.data.sub };
  } catch {
    return null;
  }
};
