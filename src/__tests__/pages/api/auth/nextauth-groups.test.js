// Homelab fork: the OIDC groups claim is kept in the encrypted session token at sign-in.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { nextAuthMock } = vi.hoisted(() => ({ nextAuthMock: vi.fn((options) => ({ options })) }));

vi.mock("next-auth", () => ({ default: nextAuthMock }));
vi.mock("utils/logger", () => ({ default: vi.fn(() => ({ debug: vi.fn(), error: vi.fn(), warn: vi.fn() })) }));

describe("pages/api/auth/[...nextauth] groups claim", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = {
      ...originalEnv,
      HOMEPAGE_AUTH_ENABLED: "true",
      HOMEPAGE_EXTERNAL_URL: "https://dash.example",
      NEXTAUTH_SECRET: "test-session-secret-at-least-32-characters",
      HOMEPAGE_OIDC_ISSUER: "https://id.example/oauth2/openid/dash",
      HOMEPAGE_OIDC_CLIENT_ID: "dash",
      HOMEPAGE_OIDC_CLIENT_SECRET: "secret",
    };
    delete process.env.HOMEPAGE_OIDC_GROUPS_CLAIM;
    delete process.env.HOMEPAGE_OIDC_ID_TOKEN_ALG;
  });

  it("copies the groups claim into the token at sign-in and keeps it afterwards", async () => {
    const { authOptions } = await import("pages/api/auth/[...nextauth]");
    const { jwt } = authOptions.callbacks;
    const token = await jwt({ token: { sub: "u" }, profile: { sub: "u", groups: ["dash_k@id.example", "uuid-1"] } });
    expect(token).toEqual({ sub: "u", groups: ["dash_k@id.example", "uuid-1"] });
    expect(await jwt({ token })).toBe(token);
  });

  it("stores no groups when the claim is missing or malformed", async () => {
    const { authOptions } = await import("pages/api/auth/[...nextauth]");
    expect(await authOptions.callbacks.jwt({ token: { sub: "u" }, profile: { sub: "u" } })).toEqual({
      sub: "u",
      groups: [],
    });
    expect(await authOptions.callbacks.jwt({ token: {}, profile: { groups: { admin: true } } })).toEqual({
      groups: [],
    });
  });

  it("reads another claim name when configured, and keeps PKCE, state and nonce checks", async () => {
    process.env.HOMEPAGE_OIDC_GROUPS_CLAIM = "roles";
    const { authOptions } = await import("pages/api/auth/[...nextauth]");
    expect(await authOptions.callbacks.jwt({ token: {}, profile: { groups: ["a"], roles: ["b"] } })).toEqual({
      groups: ["b"],
    });
    expect(authOptions.providers[0].checks).toEqual(["pkce", "state", "nonce"]);
    expect(authOptions.session.strategy).toBe("jwt");
    expect(authOptions.useSecureCookies).toBe(true);
    // The client-side session never carries groups.
    expect(authOptions.callbacks.session).toBeUndefined();
  });

  it("accepts ID tokens signed with the configured algorithm, RS256 (upstream's default) otherwise", async () => {
    let { authOptions } = await import("pages/api/auth/[...nextauth]");
    expect(authOptions.providers[0].client).toBeUndefined();
    vi.resetModules();
    process.env.HOMEPAGE_OIDC_ID_TOKEN_ALG = "ES256";
    ({ authOptions } = await import("pages/api/auth/[...nextauth]"));
    expect(authOptions.providers[0].client).toEqual({ id_token_signed_response_alg: "ES256" });
  });
});
