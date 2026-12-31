import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { APP_NAME } from "@/lib/webapp-shared";
import { automationTabs, sectionsFor, settingsFor } from "@/lib/nav";
import { ACCESS_SECTIONS, EVERYTHING, FORMER_USER, USER_TYPES, accessOf, accessText, covers, keysOf, may, typeOf, type Access } from "@/lib/permissions";

const files = (dir: string, name: string) => (readdirSync(dir, { recursive: true }) as string[]).filter(f => f === name || f.endsWith(`/${name}`)).map(f => `${dir}/${f}`);
const everyone = (access: Access) => [...sectionsFor(access).flatMap(s => s.items), ...settingsFor(access, true)];
const own = ["/settings", "/settings/visual", "/settings/notifications"];   // everyone has these
const type = (key: string) => USER_TYPES.find(t => t.key === key)!.access;

test("the menu shows what someone has access to, and a heading only with something under it", () => {
  assert.deepEqual(everyone({}).map(i => i.href), own);
  assert.deepEqual(everyone(type("guest")).map(i => i.href), ["/dashboards", ...own]);
  assert.deepEqual(sectionsFor(type("guest")).map(s => s.title), ["Management", "Configuration"]);
  assert.deepEqual(everyone(type("installer")).map(i => i.href), ["/devices", "/integrations", "/configuration", "/areas", ...own]);
  assert.equal(everyone(type("family")).some(i => ["/integrations", "/audit", "/connect", "/security", "/settings/backup", "/settings/timezone"].includes(i.href)), false);
  assert.equal(everyone(EVERYTHING).length, ACCESS_SECTIONS.flatMap(s => s.items).length + own.length + 1);   // and Automations → Configuration, which is for whoever has one of its tabs
});

test("Automations → Configuration shows each the tabs they have access to, and every tab asks for it", () => {
  const names = (access: Access) => automationTabs(access).map(t => t.label);
  assert.deepEqual(names(EVERYTHING), ["Groups", "Variables", "Memory", "AI", "AI Instructions"]);
  assert.deepEqual([names(type("guest")), names({ chat: "edit" }), names({ dashboards: "edit" }), names({ flows: "edit" })], [[], ["AI Instructions"], ["Memory"], ["Groups", "Variables", "Memory", "AI Instructions"]]);
  const shows = readFileSync("src/lib/pages.ts", "utf8");
  for (const { href, page, needs } of automationTabs(EVERYTHING)) {
    const text = readFileSync(`src/app/(signed-in)${href}/page.tsx`, "utf8");
    assert.match(text, page ? new RegExp(`opened\\("${page}"\\)`) : /requireAccess\(/, href);
    if (page) assert.match(shows, needs.length > 1 ? new RegExp(`^  ${page}: \\{ needs: memoryNeeds\\("all"\\)`, "m") : new RegExp(`^  ${page}: \\{ needs: \\["${needs[0]}"\\]`, "m"));
  }
});

test("every page of a section, and those under it, asks for that section", () => {
  const shows = readFileSync("src/lib/pages.ts", "utf8");
  for (const { href, section, page } of everyone(EVERYTHING)) {
    if (!section) continue;
    if (page) assert.ok(shows.includes(`  ${page}: { needs: ["${section}"], `), `${page} in pages.ts`);   // what a page of the menu shows is asked for by its name
    const pages = files(`src/app/(signed-in)${href}`, "page.tsx");
    assert.ok(pages.length, href);
    // A device's page also opens from an area, a floorplan or an integration
    for (const f of pages) {
      const text = readFileSync(f, "utf8"), name = /opened\("(\w+)"\)/.exec(text)?.[1];
      // A page under one of the menu that opens by a name of its own (Flows' Groups) asks there
      if (name && name !== page) assert.match(shows, new RegExp(`^  ${name}: \\{ needs: \\["${section}(:edit)?"\\]`, "m"), f);
      else assert.match(text, href === "/devices" && f.includes("[device]") ? /requireAccess\(\.\.\.DEVICES_SHOWN\)/ : new RegExp(`requireAccess\\("${section}(:edit)?"\\)|opened\\("${page}"\\)`), f);
    }
  }
});

test("everything the server answers or does asks who may, but the sign-in, one's own things, the wall screens and what has a key", () => {
  const open = /src\/app\/api\/(auth|o365|webapp|health|kiosk|push|automations\/hook|location\/phone\/\[key\]|voice\/sound)\b|\[key\]/;
  const mine = /src\/app\/api\/(configuration\/notifications|theme|home|location\/here|location\/phone\/link|live)\b/;
  let checked = 0;
  for (const f of files("src/app/api", "route.ts").filter(f => !open.test(f))) {
    const text = readFileSync(f, "utf8"), asks = mine.test(f) ? /await requireUser\(\)|requireAccess\(|currentUser\(\)/ : /requireAccess\(|requireAdmin\(\)/;
    const handlers = text.split(/^export (?:async function|const) (?=(?:GET|POST|PUT|PATCH|DELETE)\b)/m);
    assert.ok(handlers.length > 1, f);
    for (const h of handlers.slice(1)) {
      // A handler of a shared one: that one asks
      const shared = /=> (\w+)\(/.exec(h.split("\n")[0])?.[1], body = shared ? handlers[0] : h;
      assert.match(body, asks, `${f}: ${h.slice(0, 6)}`);
      checked++;
    }
  }
  assert.ok(checked > 90, `${checked} handlers`);
});

test("access: off, use or edit, as it is kept and as it is read", () => {
  assert.ok(may({ flows: "use" }, "flows") && !may({ flows: "use" }, "flows:edit") && may({ flows: "edit" }, "flows", "scenes:edit"));
  assert.ok(!may({}, "devices", "flows:edit"));
  assert.deepEqual(accessOf(["devices:use", "devices:edit", "scenes:use", "audit:use", "nonsense"]), { devices: "edit", scenes: "use" });
  assert.deepEqual(accessOf(["scenes:edit", "scenes:use"]), { scenes: "edit" });   // a group gives more than their own
  assert.deepEqual(keysOf({ scenes: "edit", devices: "use" }), ["devices:use", "scenes:edit"]);
  assert.deepEqual(keysOf(EVERYTHING), ["administrator"]);
  assert.deepEqual(accessOf(["administrator"]), EVERYTHING);
  for (const t of USER_TYPES) { assert.deepEqual(accessOf(keysOf(t.access)), t.access); assert.equal(typeOf(t.access), t); }
  assert.equal(typeOf({ devices: "use" }), undefined);
  assert.equal(accessText({ devices: "use", scenes: "edit", audit: "edit" }), "Devices, Scenes (edit), Audit");
  assert.equal(accessText({}), "Nothing");
});

test("nobody gives more than they have", () => {
  assert.ok(covers(EVERYTHING, EVERYTHING) && covers({ flows: "edit" }, { flows: "use" }) && covers({}, {}));
  assert.ok(!covers({ flows: "use" }, { flows: "edit" }) && !covers({ security: "edit" }, EVERYTHING) && !covers({}, { flows: "use" }));
});

test("who was a user before keeps all but the administrators' pages", () => {
  const before = accessOf(FORMER_USER);
  assert.deepEqual(ACCESS_SECTIONS.flatMap(s => s.items).filter(i => before[i.key] !== "edit").map(i => i.key), ["audit", "connect", "security", "timezone"]);
});

test("a page's address doesn't have the menu's heading in it, and each entry has its page (Automations → Configuration is a page of that name)", () => {
  const all = everyone(EVERYTHING).map(i => i.href);
  for (const h of all) {
    if (h !== "/configuration") assert.doesNotMatch(h, /^\/(management|automations|location|configuration)\b/);
    assert.ok(existsSync(`src/app/(signed-in)${h}/page.tsx`), h);
  }
});

test("the name and the logo are fixed, and saving others does nothing", () => {
  assert.equal(APP_NAME, "Tiberius");
  assert.doesNotMatch(readFileSync("src/app/api/configuration/webapp/route.ts", "utf8"), /\bname:|tabTitle|\bicon:/);
});

test("notifications are only in the iPhone app", () => {
  for (const access of [EVERYTHING, {}]) {
    assert.ok(settingsFor(access, true).some(t => t.href === "/settings/notifications"));
    assert.ok(!settingsFor(access, false).some(t => t.href === "/settings/notifications"));
  }
});
