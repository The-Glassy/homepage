// Homelab fork: per-group visibility end to end, on real config files, through the real API routes and
// the dashboard's page props (pages/index: withPageAuth(() => getDashboardData())). A hidden service's
// URL, status and widget must not be served to a user without one of its groups.
import { encode } from "next-auth/jwt";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import createMockRes from "test-utils/create-mock-res";

const { confDir, httpProxy } = vi.hoisted(() => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "homepage-visibility-"));
  const files = {
    "settings.yaml": `
layout:
  Public: { style: row }
  Infra: { style: column, groups: [admins] }
  Mixed: { style: column }
`,
    "services.yaml": `
- Public:
    - Mail: { href: "https://mail.example/", siteMonitor: "https://mail.example/health" }
- Infra:
    - Vault: { href: "https://vault.example/", siteMonitor: "https://vault.example/health" }
- Mixed:
    - Open: { href: "https://open.example/" }
    - Secret:
        href: "https://secret.example/"
        siteMonitor: "https://secret.example/health"
        ping: "secret.example"
        groups: [admins]
        widget: { type: customapi, url: "https://secret.example/api" }
    - Team: { href: "https://team.example/", groups: [team, admins] }
- OnlySecret:
    - Hidden: { href: "https://hidden.example/", groups: [admins] }
`,
    "bookmarks.yaml": `
- Links:
    - Pub: [{ href: "https://pub.example/" }]
    - Priv: [{ href: "https://priv.example/", groups: [admins] }]
`,
    "widgets.yaml": `
- datetime: { format: { timeStyle: short } }
- greeting: { text: "admins only", groups: [admins] }
`,
    "docker.yaml": "",
    "kubernetes.yaml": "",
    "proxmox.yaml": "",
    "custom.css": "",
    "custom.js": "",
  };
  for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content);
  process.env.HOMEPAGE_CONFIG_DIR = dir;
  return { confDir: dir, httpProxy: vi.fn(async () => [200, "text/plain", Buffer.from("ok")]) };
});

vi.mock("utils/proxy/http", () => ({ httpProxy }));
vi.mock("next-i18next/pages/serverSideTranslations", () => ({ serverSideTranslations: vi.fn(async () => ({})) }));
vi.mock("utils/logger", () => ({ default: () => ({ error: vi.fn(), warn: vi.fn(), debug: vi.fn(), info: vi.fn() }) }));

const HIDDEN_FROM_TEAM = ["vault.example", "secret.example", "hidden.example", "priv.example", "admins only", "Infra"];

describe("per-group visibility through the routes", () => {
  const secret = "test-session-secret-at-least-32-characters";

  beforeEach(async () => {
    vi.stubEnv("HOMEPAGE_AUTH_ENABLED", "true");
    vi.stubEnv("HOMEPAGE_AUTH_SECRET", secret);
    vi.stubEnv("HOMEPAGE_EXTERNAL_URL", "http://localhost:3000");
    vi.stubEnv("NEXTAUTH_SECRET", "");
    vi.stubEnv("NEXTAUTH_URL", "");
    httpProxy.mockClear();
    (await import("utils/config/dashboard")).invalidateDashboardData();
  });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(() => require("node:fs").rmSync(confDir, { recursive: true, force: true }));

  const as = async (groups, query = {}) => ({
    query,
    headers: {},
    cookies: { "next-auth.session-token": await encode({ token: { sub: "u", groups }, secret }) },
  });

  const routes = {
    "services/index": () => import("pages/api/services/index"),
    "services/proxy": () => import("pages/api/services/proxy"),
    siteMonitor: () => import("pages/api/siteMonitor"),
    ping: () => import("pages/api/ping"),
    bookmarks: () => import("pages/api/bookmarks"),
    "widgets/index": () => import("pages/api/widgets/index"),
  };

  async function call(route, req) {
    const { default: handler } = await routes[route]();
    const res = createMockRes();
    await handler(req, res);
    return res;
  }

  const names = (groups) => groups.map((g) => [g.name, g.services.map((s) => s.name)]);

  it("serves each user only their services", async () => {
    expect(names((await call("services/index", await as(["team"]))).body)).toEqual([
      ["Public", ["Mail"]],
      ["Mixed", ["Open", "Team"]],
    ]);
    expect(names((await call("services/index", await as([]))).body)).toEqual([
      ["Public", ["Mail"]],
      ["Mixed", ["Open"]],
    ]);
    expect(names((await call("services/index", await as(["admins"]))).body)).toEqual([
      ["Public", ["Mail"]],
      ["Infra", ["Vault"]],
      ["Mixed", ["Open", "Secret", "Team"]],
      ["OnlySecret", ["Hidden"]],
    ]);
    const body = JSON.stringify((await call("services/index", await as(["team"]))).body);
    HIDDEN_FROM_TEAM.forEach((text) => expect(body).not.toContain(text));
  });

  it("checks and pings only visible services", async () => {
    const team = await call("siteMonitor", await as(["team"], { groupName: "Mixed", serviceName: "Secret" }));
    expect(team.statusCode).toBe(400);
    const infra = await call("siteMonitor", await as(["team"], { groupName: "Infra", serviceName: "Vault" }));
    expect(infra.statusCode).toBe(400);
    expect(httpProxy).not.toHaveBeenCalled();
    const admins = await call("siteMonitor", await as(["admins"], { groupName: "Mixed", serviceName: "Secret" }));
    expect(admins.statusCode).toBe(200);
    expect(httpProxy).toHaveBeenCalledWith("https://secret.example/health", { method: "HEAD" });
    expect((await call("ping", await as(["team"], { groupName: "Mixed", serviceName: "Secret" }))).statusCode).toBe(
      400,
    );
  });

  it("never proxies a hidden service's widget", async () => {
    const res = await call("services/proxy", await as(["team"], { group: "Mixed", service: "Secret", index: "0" }));
    expect(res.statusCode).toBe(403);
    expect(httpProxy).not.toHaveBeenCalled();
  });

  it("filters bookmarks and info widgets", async () => {
    const bookmarks = (await call("bookmarks", await as(["team"]))).body;
    expect(bookmarks.map((g) => [g.name, g.bookmarks.map((b) => b.name)])).toEqual([["Links", ["Pub"]]]);
    const widgets = (await call("widgets/index", await as(["team"]))).body;
    expect(widgets.map((w) => w.type)).toEqual(["datetime"]);
    expect((await call("widgets/index", await as(["admins"]))).body.map((w) => w.type)).toEqual([
      "datetime",
      "greeting",
    ]);
  });

  it("renders each user's page props from their own filtered data, layout included", async () => {
    const { withPageAuth } = await import("utils/auth");
    const { getDashboardData } = await import("utils/config/dashboard");
    const getServerSideProps = withPageAuth(async () => ({ props: await getDashboardData() }));
    const page = async (groups) =>
      getServerSideProps({ req: await as(groups), res: createMockRes(), resolvedUrl: "/" });

    const admins = await page(["admins"]);
    const team = await page(["team"]);
    const adminsAgain = await page(["admins"]);
    expect(Object.keys(admins.props.initialSettings.layout)).toEqual(["Public", "Infra", "Mixed"]);
    expect(Object.keys(team.props.initialSettings.layout)).toEqual(["Public", "Mixed"]);
    expect(names(team.props.fallback["/api/services"])).toEqual([
      ["Public", ["Mail"]],
      ["Mixed", ["Open", "Team"]],
    ]);
    const props = JSON.stringify(team.props);
    HIDDEN_FROM_TEAM.forEach((text) => expect(props).not.toContain(text));
    // The cache holds one copy per group set: the team page did not replace the admins one.
    expect(adminsAgain.props.fallback["/api/services"]).toHaveLength(4);

    const anonymous = await getServerSideProps({
      req: { headers: {}, cookies: {} },
      res: createMockRes(),
      resolvedUrl: "/",
    });
    expect(anonymous.redirect.destination).toBe("/auth/signin?callbackUrl=%2F");
  });

  it("keeps rejecting anonymous API requests", async () => {
    for (const route of ["services/index", "bookmarks", "widgets/index", "siteMonitor", "services/proxy"]) {
      expect((await call(route, { query: {}, headers: {}, cookies: {} })).statusCode).toBe(401);
    }
  });
});
