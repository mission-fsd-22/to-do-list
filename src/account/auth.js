import {
  randomBytes,
  createHash,
  scrypt as scryptCallback,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);
const work = { N: 131072, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const sessionMs = 7 * 24 * 60 * 60 * 1000;
const cookieName = "daily_session";

export function validateRegistration(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { name, email, jobTitle, password, confirmation } = body;
  if (
    [name, email, jobTitle, password, confirmation].some(
      (value) => typeof value !== "string",
    )
  )
    return null;
  const cleanName = name.trim();
  const cleanEmail = email.trim().toLowerCase();
  const cleanJobTitle = jobTitle.trim();
  if (
    !cleanName ||
    cleanName.length > 160 ||
    cleanJobTitle.length > 160 ||
    cleanEmail.length > 320 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) ||
    password.length < 12 ||
    password.length > 128 ||
    Buffer.byteLength(password, "utf8") > 256 ||
    password !== confirmation
  )
    return null;
  return {
    name: cleanName,
    email: cleanEmail,
    jobTitle: cleanJobTitle,
    password,
  };
}

export function validateLogin(body) {
  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    typeof body.email !== "string" ||
    typeof body.password !== "string"
  )
    return null;
  const email = body.email.trim().toLowerCase();
  if (
    email.length > 320 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    body.password.length < 1 ||
    body.password.length > 128 ||
    Buffer.byteLength(body.password, "utf8") > 256
  )
    return null;
  return { email, password: body.password };
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 64, work);
  return `scrypt$v1$${work.N}$${work.r}$${work.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password, stored) {
  const parts = stored?.split("$");
  if (
    parts?.length !== 7 ||
    parts[0] !== "scrypt" ||
    parts[1] !== "v1" ||
    parts[2] !== String(work.N) ||
    parts[3] !== String(work.r) ||
    parts[4] !== String(work.p)
  )
    return false;
  const salt = Buffer.from(parts[5], "base64");
  const expected = Buffer.from(parts[6], "base64");
  if (salt.length !== 16 || expected.length !== 64) return false;
  const actual = await scrypt(password, salt, 64, work);
  return timingSafeEqual(actual, expected);
}

export function newSession() {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: tokenHash(token) };
}

export function tokenHash(token) {
  return createHash("sha256").update(token).digest();
}

export function readSessionCookie(header) {
  const value = header
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`));
  const token = value?.slice(cookieName.length + 1);
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}

export function setSessionCookie(response, token, secure) {
  response.cookie(cookieName, token, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: sessionMs,
  });
}

export function clearSessionCookie(response, secure) {
  response.clearCookie(cookieName, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
  });
}
