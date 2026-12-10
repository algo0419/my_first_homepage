const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const html = fs.readFileSync(
  path.join(__dirname, "../public/tokyo-christmas-2026.html"),
  "utf8",
);
const app = html.match(/<script id="trip-app">([\s\S]*?)<\/script>/)[1];
const plain = (value) => JSON.parse(JSON.stringify(value));
const data = vm.runInNewContext(
  app.slice(0, app.indexOf("function map(")) + "; data",
);

test("standalone itinerary script parses", () => {
  new vm.Script(app);
});

test("Narita remains the only airport in the itinerary", () => {
  assert.equal(/Haneda|하네다/.test(html), false);
  assert.ok(html.includes("나리타 도착 및 시내 이동"));
  assert.ok(html.includes("N’EX"));
});

test("all 23 events and three restaurant links remain", () => {
  assert.deepEqual(plain(data.map((day) => day.events.length)), [9, 10, 4]);
  assert.equal(
    data.flatMap((day) => day.events).filter((event) => event[5]).length,
    3,
  );
  assert.ok(app.includes("타베로그에서 찾기"));
});

test("checklists, editing controls and persistence code are removed", () => {
  assert.equal(
    /<input\b|<textarea\b|progressbar|checklist|checkProgress|saveNow|saveCopy|exportData|importData|localStorage|trip-state|saved-data|state\./i.test(
      html,
    ),
    false,
  );
  assert.equal(
    /준비물|기록 초기화|완료 체크|기록 내보내기|기기에 저장/.test(html),
    false,
  );
  const nav = html.match(/<nav\b[\s\S]*?<\/nav>/)[0];
  assert.equal((nav.match(/<a\b/g) || []).length, 3);
  assert.equal(/href="#check"/.test(nav), false);
});

test("all 15 transport inserts retain valid destinations and event anchors", () => {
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
    assert.ok(data[day]?.events[event]);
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
