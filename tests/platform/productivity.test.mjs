import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { productivityStore, productivityRoutes } from "../../deploy/productivity.mjs";
const key = "ab".repeat(32),
  day = 86400000;
const event = (id, event, detail = "", continued = false) => ({
  id,
  event,
  detail,
  continued,
  op: randomUUID(),
});
test("daily uniques, outcomes, idempotency and exact UTC return dates", () => {
  let now = Date.UTC(2027, 0, 1);
  const db = productivityStore(":memory:", key, () => now);
  const a = randomUUID(),
    b = randomUUID(),
    c = randomUUID();
  for (const e of [
    "ready",
    "opened",
    "sample",
    "sampleDownload",
    "created",
    "exportFailed",
  ])
    db.record(event(c, e));
  db.record(event(c, "edit", "face"));
  db.record(event(c, "edit", "hair"));
  assert.equal(db.report().daily[0].productive, 0);
  const save = event(a, "createdEdited");
  db.record(save);
  db.record(save);
  db.record(event(a, "created"));
  db.record(event(a, "export", "glb"));
  db.record(event(a, "export", "glb"));
  db.record(event(b, "export", "vfx"));
  let row = db.report().daily[0];
  assert.deepEqual(
    [
      row.editors,
      row.productive,
      row.saves,
      row.created,
      row.multiProject,
      row.exports,
      row.exporters,
      row.editMinutes,
      row.d1,
    ],
    [3, 2, 1, 3, 1, 3, 2, 1, null],
  );
  now += day;
  db.record(save);
  assert.equal(db.report().daily[1].productive, 0);
  db.record(event(a, "saved", "", true));
  db.record(event(a, "export", "vfx", true));
  assert.equal(db.report().daily[0].d1, null);
  now += 6 * day;
  db.record(event(b, "saved"));
  assert.equal(db.report().daily[0].d7, null);
  now += 23 * day;
  db.record(event(a, "saved"));
  db.record(event(b, "saved"));
  now += day;
  const { daily } = db.report();
  assert.deepEqual(
    [
      daily[0].d1,
      daily[0].d7,
      daily[0].d30,
      daily[1].returning,
      daily[1].continued,
      daily[1].newCreators,
      daily[1].d1,
    ],
    [1, 1, 2, 1, 1, 0, null],
  );
  assert.ok(!JSON.stringify(daily).includes(a));
  db.close();
});
test("only same-origin, fixed categories are accepted and reports are private", async (t) => {
  const origin = "https://example.org";
  const routes = productivityRoutes({
    file: ":memory:",
    password: key,
    origin,
  });
  const server = createServer(routes.handle);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => {
    server.close();
    routes.close();
  });
  const url = "http://127.0.0.1:" + server.address().port;
  const send = (body, headers) =>
    fetch(url, {
      method: "POST",
      headers: { origin, "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  const save = event(randomUUID(), "saved");
  assert.equal(
    (await send(save, { origin: "https://other.example" })).status,
    403,
  );
  assert.equal((await send({ ...save, file: "x" })).status, 400);
  assert.equal((await send({ ...save, detail: "x" })).status, 400);
  assert.equal((await send(save, { dnt: "1" })).status, 204);
  assert.equal((await fetch(url)).status, 401);
  const report = async () =>
    (
      await (
        await fetch(url, { headers: { Authorization: "Bearer " + key } })
      ).json()
    ).daily[0];
  assert.equal((await report()).productive, 0);
  assert.equal((await send(save)).status, 204);
  assert.equal((await report()).productive, 1);
});
