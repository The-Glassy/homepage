import { describe, expect, it } from "vitest";

import {
  canSee,
  filterBookmarkGroups,
  filterLayout,
  filterServiceGroups,
  filterWidgets,
  findLayoutEntry,
  normalizeGroups,
  runAsViewer,
  viewerGroups,
  viewerKey,
  visibleGroupNames,
} from "utils/visibility";

const service = (name, groups) => ({ name, type: "service", ...(groups ? { groups } : {}) });

describe("utils/visibility", () => {
  it("normalizes a groups claim or setting", () => {
    expect(normalizeGroups(["a", "", 3, "b"])).toEqual(["a", "b"]);
    expect(normalizeGroups(" a, b ,,c ")).toEqual(["a", "b", "c"]);
    expect(normalizeGroups(undefined)).toEqual([]);
    expect(normalizeGroups({ a: 1 })).toEqual([]);
  });

  it("shows an entry without groups to everyone and a restricted one to members only", () => {
    expect(canSee({}, [])).toBe(true);
    expect(canSee({ groups: [] }, [])).toBe(true);
    expect(canSee({ groups: ["admins"] }, [])).toBe(false);
    expect(canSee({ groups: ["admins", "team"] }, ["team"])).toBe(true);
    // Exact names only: no prefix, suffix or case matches.
    expect(canSee({ groups: ["admins"] }, ["admin", "admins2", "ADMINS", "x-admins"])).toBe(false);
  });

  it("has no groups outside a viewer scope (fails closed) and the scope's groups inside", async () => {
    expect(viewerGroups()).toEqual([]);
    expect(canSee({ groups: ["admins"] })).toBe(false);
    const inside = await runAsViewer(["admins"], async () => {
      await new Promise((resolve) => setTimeout(resolve, 1));
      return [viewerGroups(), canSee({ groups: ["admins"] })];
    });
    expect(inside).toEqual([["admins"], true]);
    expect(viewerGroups()).toEqual([]);
  });

  it("keeps concurrent viewers apart", async () => {
    const seen = await Promise.all(
      ["a", "b", "c"].map((group) =>
        runAsViewer([group], async () => {
          await new Promise((resolve) => setTimeout(resolve, 5 - group.charCodeAt(0) + 97));
          return viewerGroups();
        }),
      ),
    );
    expect(seen).toEqual([["a"], ["b"], ["c"]]);
  });

  it("keys caches by the set of groups", () => {
    expect(viewerKey(["b", "a", "a"])).toBe(viewerKey(["a", "b"]));
    expect(viewerKey([])).not.toBe(viewerKey(["a"]));
  });

  it("filters services, layout-restricted groups and nested groups", () => {
    const groups = [
      { name: "Public", services: [service("Mail"), service("Vault", ["admins"])], groups: [] },
      { name: "Infra", services: [service("Grafana")], groups: [] },
      {
        name: "Parent",
        services: [],
        groups: [
          { name: "Child", services: [service("Team", ["team"])], groups: [] },
          { name: "Locked", services: [service("Open")], groups: [] },
        ],
      },
    ];
    const layout = { Infra: { style: "row", groups: ["admins"] }, Parent: { Locked: { groups: ["admins"] } } };

    const team = filterServiceGroups(groups, layout, ["team"]);
    expect(team.map((g) => g.name)).toEqual(["Public", "Parent"]);
    expect(team[0].services.map((s) => s.name)).toEqual(["Mail"]);
    expect(team[1].groups.map((g) => g.name)).toEqual(["Child"]);
    expect(team[1].groups[0].services.map((s) => s.name)).toEqual(["Team"]);

    const admins = filterServiceGroups(groups, layout, ["admins"]);
    expect(admins.map((g) => g.name)).toEqual(["Public", "Infra", "Parent"]);
    expect(admins[2].groups[0].services).toEqual([]);
    // The input is not modified.
    expect(groups[0].services).toHaveLength(2);
  });

  it("leaves discovered groups without subgroups as they were", () => {
    expect(filterServiceGroups([{ name: "Docker", services: [service("x")] }], undefined, [])).toEqual([
      { name: "Docker", services: [service("x")] },
    ]);
  });

  it("filters bookmarks and drops emptied bookmark groups", () => {
    const groups = [
      { name: "Links", bookmarks: [{ name: "Pub" }, { name: "Priv", groups: ["admins"] }] },
      { name: "Private", bookmarks: [{ name: "Only", groups: ["admins"] }] },
      { name: "Locked", bookmarks: [{ name: "Open" }] },
    ];
    const layout = { Locked: { groups: ["admins"] } };
    expect(filterBookmarkGroups(groups, layout, [])).toEqual([{ name: "Links", bookmarks: [{ name: "Pub" }] }]);
    expect(filterBookmarkGroups(groups, layout, ["admins"])).toHaveLength(3);
  });

  it("filters info widgets by their options", () => {
    const widgets = [
      { type: "search", options: { index: 0 } },
      { type: "greeting", options: { index: 1, groups: ["admins"] } },
    ];
    expect(filterWidgets(widgets, [])).toEqual([widgets[0]]);
    expect(filterWidgets(widgets, ["admins"])).toEqual(widgets);
  });

  it("finds layout entries at any depth and ignores settings that are not groups", () => {
    const layout = { A: { style: "row", B: { columns: 2 } }, C: null, groups: ["x"] };
    expect(findLayoutEntry(layout, "B")).toEqual({ columns: 2 });
    expect(findLayoutEntry(layout, "C")).toBeUndefined();
    expect(findLayoutEntry(layout, "groups")).toBeUndefined();
    expect(findLayoutEntry(undefined, "A")).toBeUndefined();
  });

  it("keeps only the layout of shown groups, with their settings", () => {
    const layout = {
      Public: { style: "row", columns: 4 },
      Infra: { style: "column", groups: ["admins"] },
      Parent: { tab: "One", Child: { style: "row" }, Hidden: { groups: ["admins"] } },
      Empty: null,
    };
    const shown = visibleGroupNames(
      [
        { name: "Public", services: [] },
        { name: "Parent", groups: [{ name: "Child", groups: [] }] },
      ],
      [],
    );
    expect(filterLayout(layout, shown)).toEqual({
      Public: { style: "row", columns: 4 },
      Parent: { tab: "One", Child: { style: "row" } },
    });
    expect(filterLayout(undefined, shown)).toBeUndefined();
  });
});
