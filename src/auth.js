import { randomBytes, scrypt, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt);
const SESSION_MS = 14 * 24 * 60 * 60 * 1000;
const sha = (value) => createHash("sha256").update(value).digest("hex");

export const USERNAME = /^[a-z0-9_.-]{3,32}$/;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password, salt, 64);
  return `${salt.toString("hex")}:${key.toString("hex")}`;
}

function checkPassword(password) {
  if (typeof password !== "string" || password.length < 8 || password.length > 200)
    throw new Error("Passwort: mindestens 8 Zeichen");
}

export async function changePassword(store, name, password) {
  checkPassword(password);
  store.db.users[name].password = await hashPassword(password);
  store.save();
}

/** Gesperrt oder abgelaufen: keine Anmeldung und keine laufende Sitzung. */
export const isActive = (user) => !user.blocked && !(user.expires && user.expires <= Date.now());

export function checkExpiry(value) {
  if (value === undefined || value === null || value === "") return null;
  const time = Number(value);
  if (!Number.isFinite(time) || time <= Date.now()) throw new Error("Das Ablaufdatum muss in der Zukunft liegen");
  return time;
}

export async function createUser(store, name, password, role = "user", expires = null) {
  name = String(name || "").trim().toLowerCase();
  if (!USERNAME.test(name)) throw new Error("Name: 3–32 Zeichen (a–z, 0–9, _ . -)");
  checkPassword(password);
  if (!["user", "admin"].includes(role)) throw new Error("Unbekannte Rolle");
  if (Object.hasOwn(store.db.users, name)) throw new Error("Name ist schon vergeben");
  const until = checkExpiry(expires);
  store.db.users[name] = { password: await hashPassword(password), role, created: Date.now(), expires: until };
  store.save();
}

export async function verifyLogin(store, name, password) {
  const user = Object.hasOwn(store.db.users, name) ? store.db.users[name] : null;
  // Auch bei unbekanntem Namen rechnen, damit die Antwortzeit nichts verrät.
  const [salt, expected] = (user?.password ?? `00:${"00".repeat(64)}`).split(":");
  const key = await scryptAsync(String(password).slice(0, 200), Buffer.from(salt, "hex"), 64);
  return timingSafeEqual(key, Buffer.from(expected, "hex")) && Boolean(user);
}

export function createSession(store, name) {
  const sid = randomBytes(32).toString("base64url");
  const now = Date.now();
  for (const [key, s] of Object.entries(store.db.sessions))
    if (s.expires < now) delete store.db.sessions[key];
  store.db.sessions[sha(sid)] = {
    user: name,
    proxyToken: randomBytes(32).toString("base64url"),
    expires: now + SESSION_MS,
  };
  store.save();
  return { sid, maxAge: SESSION_MS / 1000 };
}

function resolveSession(store, key) {
  const session = store.db.sessions[key];
  if (!session || session.expires < Date.now()) return null;
  const user = Object.hasOwn(store.db.users, session.user) && store.db.users[session.user];
  return user && isActive(user) ? { key, name: session.user, role: user.role, proxyToken: session.proxyToken } : null;
}

export const sessionFromSid = (store, sid) => (sid ? resolveSession(store, sha(sid)) : null);

export function sessionFromProxyToken(store, token) {
  const entry = Object.entries(store.db.sessions).find(([, s]) => s.proxyToken === token);
  return entry ? resolveSession(store, entry[0]) : null;
}

export function dropSessions(store, predicate) {
  for (const [key, s] of Object.entries(store.db.sessions))
    if (predicate(key, s)) delete store.db.sessions[key];
  store.save();
}
