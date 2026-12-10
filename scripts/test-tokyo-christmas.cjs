const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const html = fs.readFileSync(
  path.join(__dirname, "../public/tokyo-christmas-2026.html"),
  "utf8",
);
const script = (id) =>
  html.match(new RegExp(`<script id="${id}">([\\s\\S]*?)<\\/script>`))[1];
const context = vm.createContext({});
vm.runInContext(script("trip-state"), context);
const plain = (value) => JSON.parse(JSON.stringify(value));

test("Narita is the only airport in the itinerary", () => {
  assert.equal(/Haneda|하네다/.test(html), false);
  assert.ok(html.includes("나리타 도착 및 시내 이동"));
  assert.ok(html.includes("N’EX"));
});

test("all 15 transport inserts have valid event anchors and directions", () => {
  const app = script("trip-app");
  const transport = app.slice(
    app.indexOf("const hotel ="),
    app.indexOf("const tabelog ="),
  );
  const { transfers, routeLink, transportSources } = vm.runInNewContext(
    transport + "; ({ transfers, routeLink, transportSources })",
    { URLSearchParams },
  );
  assert.equal(Object.keys(transfers).length, 15);
  for (const [id, routes] of Object.entries(transfers)) {
    const [day, event] = id.split("-").map(Number);
    assert.ok(day >= 0 && day < 3 && event >= 0 && event < [9, 10, 4][day]);
    for (const route of routes) {
      const url = new URL(routeLink(route.from, route.to, route.mode));
      assert.equal(url.hostname, "www.google.com");
      assert.ok(url.searchParams.get("origin"));
      assert.ok(url.searchParams.get("destination"));
      assert.ok(
        ["transit", "walking"].includes(url.searchParams.get("travelmode")),
      );
      if (route.source)
        assert.ok(transportSources[route.source].startsWith("https://"));
    }
  }
});

test("standalone scripts parse", () => {
  new vm.Script(script("trip-state"));
  new vm.Script(script("trip-app"));
});

test("existing v1 checkmarks and meal notes are retained", () => {
  const legacy = {
    done: { "0-6": true },
    checks: { 0: true, 6: false },
    meals: {
      "0-6": { name: "Dinner", url: "https://example.com", notes: "18:30" },
    },
  };
  assert.deepEqual(plain(context.normalizeTripState(legacy)), legacy);
});

test("malformed state cannot introduce unexpected fields", () => {
  for (const value of [null, [], "invalid", 12])
    assert.throws(() => context.normalizeTripState(value));
  const value = JSON.parse(
    '{"done":{"0-0":"false","0-1":true,"__proto__":true},"checks":{"0":1,"1":true},"meals":{"0-6":{"name":"Dinner","notes":4,"extra":"ignored"}}}',
  );
  assert.deepEqual(plain(context.normalizeTripState(value)), {
    done: { "0-1": true },
    checks: { 1: true },
    meals: { "0-6": { name: "Dinner" } },
  });
});

test("save round-trip includes a durable timestamp", () => {
  const entries = new Map();
  const storage = { setItem: (key, value) => entries.set(key, value) };
  const value = { checks: { 2: true }, meals: { "1-2": { notes: "Lunch" } } };
  const saved = context.storeTripState(
    storage,
    "existing-key",
    value,
    "2026-12-11T01:02:03.000Z",
  );
  assert.deepEqual(JSON.parse(entries.get("existing-key")), plain(saved));
  assert.equal(saved.savedAt, "2026-12-11T01:02:03.000Z");
  assert.equal(saved.checks[2], true);
});

test("blocked storage surfaces failure and does not report a successful save", () => {
  const input = { checks: { 1: true } };
  assert.throws(() =>
    context.storeTripState(
      {
        setItem() {
          throw new Error("Quota exceeded");
        },
      },
      "key",
      input,
    ),
  );
  assert.equal(input.savedAt, undefined);
  assert.equal(input.checks[1], true);
});

test("record export and import round-trip; unrelated files are rejected", () => {
  const state = {
    done: { "2-2": true },
    checks: { 5: true },
    meals: { "1-6": { notes: "A < B & C" } },
  };
  assert.deepEqual(
    plain(
      context.readTripBackup(
        JSON.stringify({ app: "tokyo-christmas-2026", version: 1, state }),
      ),
    ),
    state,
  );
  for (const text of [
    "bad json",
    "{}",
    '{"app":"tokyo-christmas-2026","version":2,"state":{}}',
    '{"app":"tokyo-christmas-2026","version":1,"state":null}',
  ]) {
    assert.throws(() => context.readTripBackup(text));
  }
});

test("HTML copies preserve literal text without terminating the JSON script", () => {
  const notes = '</script><script>alert("x")</script> <3 & quotes "';
  const encoded = context.serializeTripState(
    { meals: { "0-6": { notes } } },
    "copy-123",
  );
  assert.equal(encoded.includes("<"), false);
  assert.equal(JSON.parse(encoded).meals["0-6"].notes, notes);
  assert.equal(JSON.parse(encoded).copyId, "copy-123");
});

test("transport additions retain the original 23 event IDs and three meal IDs", () => {
  const itinerary = script("trip-app").split("let embedded")[0];
  const values = vm.runInNewContext(
    itinerary +
      "; ({ counts: data.map(d => d.events.length), meals: data.flatMap((d, i) => d.events.flatMap((e, j) => e[5] ? [i + '-' + j] : [])), checks: checklist.length })",
  );
  assert.deepEqual(plain(values), {
    counts: [9, 10, 4],
    meals: ["0-6", "1-2", "1-6"],
    checks: 7,
  });
});
