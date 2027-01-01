// Website only. Aggregate events into UTC days. No project identifier or event log.
import { createRequire } from "node:module";
import { createHmac, timingSafeEqual } from "node:crypto";

const DAY = 86400000;
const iso = (d) => new Date(d * DAY).toISOString().slice(0, 10);
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const events = new Set([
  "ready",
  "opened",
  "created",
  "createdEdited",
  "saved",
  "sample",
  "sampleDownload",
  "export",
  "exportFailed",
  "effectCreated",
  "materialCreated",
  "emitterAdded",
  "shaderCreated",
  "assetImported",
  "rigged",
  "image",
]);
const edits = new Set([
  "body",
  "face",
  "hair",
  "clothing",
  "pose",
  "animation",
  "other",
  "effect",
  "material",
  "shader",
]);
const formats = new Set([
  "project",
  "face",
  "voice",
  "glb",
  "obj",
  "game",
  "animation",
  "vrm",
  "assembly",
  "maps",
  "csv",
  "other",
  "vfx",
  "example",
  "effect",
]);
const metrics = [
  "editors",
  "opened",
  "created",
  "saves",
  "productive",
  "returning",
  "continued",
  "newCreators",
  "exporters",
  "exports",
  "failed",
  "editorsEditing",
  "editMinutes",
  "sample",
  "sampleDownload",
  "multiProject",
  "d1",
  "d7",
  "d30",
];
const windows = [1, 7, 30];
export function validEvent(x) {
  if (
    !x ||
    typeof x !== "object" ||
    !Object.keys(x).every((k) =>
      ["id", "op", "event", "detail", "continued"].includes(k),
    )
  )
    return false;
  if (
    typeof x.id !== "string" ||
    typeof x.op !== "string" ||
    !uuid.test(x.id) ||
    !uuid.test(x.op) ||
    typeof x.continued !== "boolean"
  )
    return false;
  if (x.event === "edit") return edits.has(x.detail);
  if (x.event === "export") return formats.has(x.detail);
  return events.has(x.event) && x.detail === "";
}
export function productivityStore(file, password, clock = Date.now) {
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite");
  const db = new DatabaseSync(file);
  const today = () => Math.floor(clock() / DAY);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS totals(day INTEGER, metric TEXT, n INTEGER NOT NULL, PRIMARY KEY(day,metric)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS creators(browser BLOB PRIMARY KEY, first INTEGER, last INTEGER) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS recent(day INTEGER, browser BLOB, tag TEXT, PRIMARY KEY(day,browser,tag)) WITHOUT ROWID;`);
  const inc = db.prepare(
    "INSERT INTO totals VALUES(?,?,1) ON CONFLICT(day,metric) DO UPDATE SET n=n+1",
  );
  const unique = db.prepare("INSERT OR IGNORE INTO recent VALUES(?,?,?)");
  const lookup = db.prepare("SELECT first,last FROM creators WHERE browser=?");
  const save = db.prepare(
    "INSERT INTO creators VALUES(?,?,?) ON CONFLICT(browser) DO UPDATE SET last=excluded.last",
  );
  const start = db.prepare(
    "INSERT OR IGNORE INTO totals VALUES(?, 'editors', 0)",
  );
  start.run(today());
  const erase = db.prepare("DELETE FROM recent WHERE day<?");
  let cleaned = -1;
  function record(input) {
    if (!validEvent(input)) throw Error("invalid event");
    const { id, op, event, detail, continued } = input;
    const d = today();
    const key = createHmac("sha256", password)
      .update("work:" + id)
      .digest();
    const add = (m) => inc.run(d, m);
    const once = (tag) => unique.run(d, key, tag).changes === 1;
    const distinct = (m) => {
      if (once(m)) add(m);
    };
    if (d !== cleaned) {
      erase.run(d - 1);
      cleaned = d;
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      if (
        !db
          .prepare("SELECT 1 FROM recent WHERE day=? AND browser=? AND tag=?")
          .get(d - 1, key, op) &&
        once(op)
      ) {
        distinct("editors");
        if (event === "edit") {
          distinct("editorsEditing");
          distinct("edit." + detail);
          if (once("m" + Math.floor(clock() / 60000))) add("editMinutes");
        } else if (event !== "ready") {
          const created = event === "created" || event === "createdEdited";
          if (created) {
            add("created");
            if (!once("oneProject")) distinct("multiProject");
          }
          if (event === "saved" || event === "createdEdited") add("saves");
          else if (event === "export") {
            add("exports");
            add("format." + detail);
            distinct("exporters");
          } else if (event === "exportFailed") add("failed");
          else if (!created) add(event);
          if (["saved", "createdEdited", "export"].includes(event)) {
            const prev = lookup.get(key);
            if (!prev || prev.last !== d) {
              const first = prev?.first ?? d;
              add("productive");
              add(prev ? "returning" : "newCreators");
              if (windows.includes(d - first))
                inc.run(first, "d" + (d - first));
              save.run(key, first, d);
            }
            if (continued) distinct("continued");
          }
        }
      }
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
  function report() {
    const end = today();
    const first = db.prepare("SELECT min(day) AS d FROM totals").get().d;
    const rows = [];
    const start = Math.max(first, end - 365);
    for (let d = start; d <= end; d++)
      rows.push({
        day: iso(d),
        ...Object.fromEntries(metrics.map((m) => [m, 0])),
      });
    for (const { day, metric, n } of db
      .prepare("SELECT * FROM totals WHERE day BETWEEN ? AND ?")
      .all(start, end))
      rows[day - start][metric] = n;
    for (const [i, row] of rows.entries()) {
      for (const n of windows)
        if (!row.newCreators || start + i + n >= end) row["d" + n] = null;
    }
    return { since: iso(first), daily: rows };
  }
  return { record, report, close: () => db.close() };
}
export function productivityRoutes({ file, password, origin }) {
  if (!file || !password || !/^[a-f0-9]{64}$/.test(password)) return;
  const store = productivityStore(file, password);
  const secret = Buffer.from("Bearer " + password);
  const hits = new Map();
  let reset = 0;
  async function handle(req, res) {
    res.setHeader("Cache-Control", "no-store");
    const done = (code) => res.writeHead(code).end();
    try {
      if (req.method === "GET") {
        const auth = Buffer.from(req.headers.authorization || "");
        if (auth.length !== secret.length || !timingSafeEqual(auth, secret))
          return done(401);
        return res
          .writeHead(200, { "Content-Type": "application/json" })
          .end(JSON.stringify(store.report()));
      }
      if (req.method !== "POST") return done(405);
      if (req.headers.origin !== origin) return done(403);
      if (req.headers.dnt === "1" || req.headers["sec-gpc"] === "1")
        return done(204);
      if (req.headers["content-type"]?.split(";")[0] !== "application/json")
        return done(415);
      if (Date.now() >= reset) {
        hits.clear();
        reset = Date.now() + 60000;
      }
      const ip = req.headers["x-real-ip"] || req.socket.remoteAddress;
      const n = (hits.get(ip) || 0) + 1;
      if (n > 360 || hits.size >= 20000) return done(429);
      hits.set(ip, n);
      let body = "";
      req.setEncoding("utf8");
      for await (const part of req) {
        body += part;
        if (body.length > 384) return done(413);
      }
      let data;
      try {
        data = JSON.parse(body);
      } catch {
        return done(400);
      }
      if (!validEvent(data)) return done(400);
      store.record(data);
      return done(204);
    } catch {
      return done(503);
    }
  }
  return { handle, close: store.close };
}
