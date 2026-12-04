/**
 * Owerri Campus Lifestyle — backend
 *
 * Bun + SQLite. No external dependencies, so it runs anywhere Bun runs.
 * Accounts, cloud saves, leaderboard, and a live "who is on campus" presence feed.
 *
 *   bun run server/server.js        # http://localhost:3000
 */

import { Database } from "bun:sqlite";
import { randomBytes } from "node:crypto";

const PORT = Number(process.env.PORT || 3000);
const DB_PATH = process.env.DB_PATH || new URL("./owerri.db", import.meta.url).pathname;
const TOKEN_DAYS = 60;

const db = new Database(DB_PATH, { create: true });
db.run("PRAGMA journal_mode = WAL;");
db.run(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pass_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);
db.run(`
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );
`);
db.run(`
  CREATE TABLE IF NOT EXISTS saves (
    user_id INTEGER PRIMARY KEY,
    state TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );
`);
db.run(`
  CREATE TABLE IF NOT EXISTS scores (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    cgpa REAL NOT NULL,
    net_worth INTEGER NOT NULL,
    week INTEGER NOT NULL,
    phase TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);
db.run(`
  CREATE TABLE IF NOT EXISTS presence (
    user_id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    place TEXT NOT NULL,
    look TEXT NOT NULL DEFAULT '{}',
    seen_at INTEGER NOT NULL
  );
`);

const now = () => Date.now();
const ONLINE_MS = 3 * 60 * 1000; // someone counts as on campus for 3 minutes after their last ping

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type,authorization",
      "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
      "cache-control": "no-store",
    },
  });
}

function bad(message, status = 400) {
  return json({ ok: false, error: message }, status);
}

function cleanName(name) {
  return String(name || "").trim().replace(/\s+/g, " ").slice(0, 18);
}

function tokenFor(userId) {
  const token = randomBytes(24).toString("hex");
  db.query("INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)").run(token, userId, now());
  return token;
}

function userFrom(req) {
  const header = req.headers.get("authorization") || "";
  const token = header.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const row = db
    .query("SELECT u.id, u.name, s.created_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?")
    .get(token);
  if (!row) return null;
  const fresh = now() - TOKEN_DAYS * 864e5;
  if (row.created_at < fresh) {
    db.query("DELETE FROM sessions WHERE token = ?").run(token);
    return null;
  }
  return { id: row.id, name: row.name, token };
}

/* ---------------- auth ---------------- */

async function register(req) {
  const body = await req.json().catch(() => ({}));
  const name = cleanName(body.name);
  const pass = String(body.pass || "");
  if (name.length < 3) return bad("Pick a name with at least 3 letters.");
  if (pass.length < 6) return bad("Password needs at least 6 characters.");
  const taken = db.query("SELECT id FROM users WHERE name = ?").get(name);
  if (taken) return bad("That name is already on campus. Pick another.", 409);
  const hash = await Bun.password.hash(pass, { algorithm: "argon2id" });
  const info = db
    .query("INSERT INTO users (name, pass_hash, created_at) VALUES (?, ?, ?)")
    .run(name, hash, now());
  const userId = Number(info.lastInsertRowid);
  return json({ ok: true, token: tokenFor(userId), user: { id: userId, name } });
}

async function login(req) {
  const body = await req.json().catch(() => ({}));
  const name = cleanName(body.name);
  const pass = String(body.pass || "");
  const row = db.query("SELECT id, name, pass_hash FROM users WHERE name = ?").get(name);
  if (!row) return bad("No account with that name.", 401);
  const ok = await Bun.password.verify(pass, row.pass_hash);
  if (!ok) return bad("Wrong password.", 401);
  return json({ ok: true, token: tokenFor(row.id), user: { id: row.id, name: row.name } });
}

/* ---------------- saves ---------------- */

function getSave(user) {
  const row = db.query("SELECT state, updated_at FROM saves WHERE user_id = ?").get(user.id);
  if (!row) return json({ ok: true, save: null });
  return json({ ok: true, save: JSON.parse(row.state), updated_at: row.updated_at });
}

async function putSave(req, user) {
  const body = await req.json().catch(() => ({}));
  if (!body || typeof body.state !== "object" || body.state === null) return bad("Missing game state.");
  const state = JSON.stringify(body.state);
  if (state.length > 400_000) return bad("That save is too large.", 413);
  db.query(
    `INSERT INTO saves (user_id, state, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at`
  ).run(user.id, state, now());
  return json({ ok: true, saved_at: now() });
}

/* ---------------- leaderboard + presence ---------------- */

async function postScore(req, user) {
  const body = await req.json().catch(() => ({}));
  const cgpa = Math.max(0, Math.min(5, Number(body.cgpa) || 0));
  const net = Math.max(0, Math.round(Number(body.net_worth) || 0));
  const week = Math.max(1, Math.round(Number(body.week) || 1));
  const phase = body.phase === "career" ? "career" : "student";
  db.query(
    "INSERT INTO scores (user_id, name, cgpa, net_worth, week, phase, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  ).run(user.id, user.name, cgpa, net, week, phase, now());
  return json({ ok: true });
}

function leaderboard() {
  const rows = db
    .query(
      `SELECT s.name, s.cgpa, s.net_worth, s.week, s.phase, s.created_at
         FROM scores s
         JOIN (SELECT user_id, MAX(net_worth) AS best FROM scores GROUP BY user_id) b
           ON b.user_id = s.user_id AND b.best = s.net_worth
        GROUP BY s.user_id
        ORDER BY s.net_worth DESC, s.cgpa DESC
        LIMIT 20`
    )
    .all();
  return json({ ok: true, players: rows });
}

async function postPresence(req, user) {
  const body = await req.json().catch(() => ({}));
  const place = String(body.place || "hostel").slice(0, 24);
  const look = JSON.stringify(body.look || {});
  db.query(
    `INSERT INTO presence (user_id, name, place, look, seen_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET place = excluded.place, look = excluded.look, seen_at = excluded.seen_at`
  ).run(user.id, user.name, place, look, now());
  return json({ ok: true });
}

function online(user) {
  const cutoff = now() - ONLINE_MS;
  db.query("DELETE FROM presence WHERE seen_at < ?").run(now() - 864e5);
  const rows = db
    .query("SELECT user_id, name, place, look FROM presence WHERE seen_at > ? ORDER BY name LIMIT 40")
    .all(cutoff)
    .map((r) => ({
      name: r.name,
      place: r.place,
      look: JSON.parse(r.look || "{}"),
      you: user ? r.user_id === user.id : false,
    }));
  return json({ ok: true, online: rows, count: rows.length });
}

function world() {
  const players = db.query("SELECT COUNT(*) AS c FROM users").get().c;
  const games = db.query("SELECT COUNT(*) AS c FROM scores").get().c;
  const top = db.query("SELECT MAX(net_worth) AS m FROM scores").get().m || 0;
  const hot = db
    .query(
      "SELECT place, COUNT(*) AS c FROM presence WHERE seen_at > ? GROUP BY place ORDER BY c DESC LIMIT 1"
    )
    .get(now() - ONLINE_MS);
  return json({ ok: true, players, runs: games, richest: top, busiest_place: hot ? hot.place : null });
}

/* ---------------- static game ---------------- */

const GAME_FILE = new URL("../game/index.html", import.meta.url).pathname;

async function serveGame() {
  const file = Bun.file(GAME_FILE);
  if (!(await file.exists())) return new Response("game/index.html missing", { status: 404 });
  return new Response(file, {
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" },
  });
}

/* ---------------- router ---------------- */

const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;

    if (method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "content-type,authorization",
          "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
          "access-control-max-age": "86400",
        },
      });
    }

    if (path === "/" || path === "/index.html") return serveGame();
    if (path === "/api/health") return json({ ok: true, service: "owerri", time: now() });

    if (path === "/api/auth/register" && method === "POST") return register(req);
    if (path === "/api/auth/login" && method === "POST") return login(req);

    const user = userFrom(req);

    if (path === "/api/me") return user ? json({ ok: true, user: { id: user.id, name: user.name } }) : bad("Not signed in.", 401);
    if (path === "/api/save") {
      if (!user) return bad("Sign in to sync your save.", 401);
      return method === "PUT" ? putSave(req, user) : getSave(user);
    }
    if (path === "/api/leaderboard") {
      if (method === "POST") {
        if (!user) return bad("Sign in to post a score.", 401);
        return postScore(req, user);
      }
      return leaderboard();
    }
    if (path === "/api/presence") {
      if (method === "POST") {
        if (!user) return bad("Sign in to appear on campus.", 401);
        return postPresence(req, user);
      }
      return online(user);
    }
    if (path === "/api/world") return world();

    return bad("Not found.", 404);
  },
});

console.log(`Owerri backend on http://localhost:${server.port}  (db: ${DB_PATH})`);
