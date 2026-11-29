// Homelab fork: the auth guards run handlers and page props with the session's groups in scope.
import { encode } from "next-auth/jwt";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import createMockRes from "test-utils/create-mock-res";
import { withAuth, withPageAuth } from "utils/auth";
import { viewerGroups } from "utils/visibility";

describe("auth guards and per-group visibility", () => {
  const secret = "test-session-secret-at-least-32-characters";
  const cookie = "__Secure-next-auth.session-token";

  beforeEach(() => {
    vi.stubEnv("HOMEPAGE_AUTH_ENABLED", "true");
    vi.stubEnv("HOMEPAGE_AUTH_SECRET", secret);
    vi.stubEnv("HOMEPAGE_EXTERNAL_URL", "https://dash.example");
    vi.stubEnv("NEXTAUTH_SECRET", "");
    vi.stubEnv("NEXTAUTH_URL", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  const session = async (groups) => ({
    headers: {},
    cookies: { [cookie]: await encode({ token: { sub: "user", ...(groups ? { groups } : {}) }, secret }) },
  });

  it("runs an API handler with the session's groups", async () => {
    const res = createMockRes();
    const handler = vi.fn(async () => res.send(viewerGroups()));
    await withAuth(handler)(await session(["team", "admins"]), res);
    expect(res.body).toEqual(["team", "admins"]);
    expect(viewerGroups()).toEqual([]);
  });

  it("gives a session without a groups claim no groups", async () => {
    const res = createMockRes();
    await withAuth(async () => res.send(viewerGroups()))(await session(), res);
    expect(res.body).toEqual([]);
  });

  it("never runs a handler for an anonymous request", async () => {
    const res = createMockRes();
    const handler = vi.fn();
    await withAuth(handler)({ headers: {}, cookies: {} }, res);
    expect(res.statusCode).toBe(401);
    expect(handler).not.toHaveBeenCalled();
  });

  it("gives public resources no groups, even with a session", async () => {
    const res = createMockRes();
    await withAuth(async () => res.send(viewerGroups()), { public: () => true })(await session(["admins"]), res);
    expect(res.body).toEqual([]);
  });

  it("sends an anonymous page visit to sign-in and a signed-in one to props with its groups", async () => {
    const getProps = vi.fn(async () => ({ props: { groups: viewerGroups() } }));
    const anonymous = await withPageAuth(getProps)({
      req: { headers: {}, cookies: {} },
      res: createMockRes(),
      resolvedUrl: "/",
    });
    expect(anonymous).toEqual({ redirect: { destination: "/auth/signin?callbackUrl=%2F", permanent: false } });
    expect(getProps).not.toHaveBeenCalled();
    const signedIn = await withPageAuth(getProps)({ req: await session(["team"]), res: createMockRes() });
    expect(signedIn).toEqual({ props: { groups: ["team"] } });
  });

  it("ignores a groups value a client could add outside the encrypted session", async () => {
    const res = createMockRes();
    const req = await session(["team"]);
    req.headers["x-auth-request-groups"] = "admins";
    req.query = { groups: "admins" };
    await withAuth(async () => res.send(viewerGroups()))(req, res);
    expect(res.body).toEqual(["team"]);
  });
});
