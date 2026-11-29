// Per-user visibility (homelab fork). A service, bookmark, info widget or layout group may carry
// `groups: [...]`; it is shown only to a signed-in user whose OIDC groups claim contains one of them.
// Entries without `groups` are visible to everyone who may open the page. The auth guards in
// utils/auth run every API handler and the page's getServerSideProps with the signed-in user's
// groups in scope, and the config loaders filter with them before anything is sent to the browser,
// so a hidden entry's URL, widget options and status are never served. Outside that scope (no
// request, auth disabled, no groups claim) the user has no groups: restricted entries stay hidden.
import { AsyncLocalStorage } from "node:async_hooks";

const viewerStorage = new AsyncLocalStorage();

const isGroupEntry = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export function normalizeGroups(value) {
  if (Array.isArray(value)) return value.filter((group) => typeof group === "string" && group.length > 0);
  if (typeof value === "string") {
    return value
      .split(",")
      .map((group) => group.trim())
      .filter(Boolean);
  }
  return [];
}

export function runAsViewer(groups, fn) {
  return viewerStorage.run({ groups: normalizeGroups(groups) }, fn);
}

export function viewerGroups() {
  return viewerStorage.getStore()?.groups ?? [];
}

// A stable key for caches that hold one user's filtered view.
export function viewerKey(groups = viewerGroups()) {
  return JSON.stringify([...new Set(groups)].sort());
}

export function canSee(entry, groups = viewerGroups()) {
  const required = normalizeGroups(entry?.groups);
  return required.length === 0 || required.some((group) => groups.includes(group));
}

// The settings.yaml layout entry for a group name, at any depth (layout groups nest as objects).
export function findLayoutEntry(layout, name) {
  if (!layout || typeof layout !== "object") return undefined;
  for (const [key, value] of Object.entries(layout)) {
    if (!isGroupEntry(value)) continue;
    if (key === name) return value;
    const nested = findLayoutEntry(value, name);
    if (nested) return nested;
  }
  return undefined;
}

// Service groups as parsed by service-helpers: drop restricted groups and services, recursively.
export function filterServiceGroups(groups, layout, viewer = viewerGroups()) {
  return (groups ?? [])
    .filter((group) => canSee(findLayoutEntry(layout, group.name), viewer))
    .map((group) => ({
      ...group,
      services: (group.services ?? []).filter((service) => canSee(service, viewer)),
      ...(group.groups ? { groups: filterServiceGroups(group.groups, layout, viewer) } : {}),
    }));
}

// Bookmark groups as returned by api-response: [{ name, bookmarks: [...] }].
export function filterBookmarkGroups(groups, layout, viewer = viewerGroups()) {
  return (groups ?? [])
    .filter((group) => canSee(findLayoutEntry(layout, group.name), viewer))
    .map((group) => ({ ...group, bookmarks: group.bookmarks.filter((bookmark) => canSee(bookmark, viewer)) }))
    .filter((group) => group.bookmarks.length > 0);
}

// Info widgets as parsed by widget-helpers: [{ type, options }].
export function filterWidgets(widgets, viewer = viewerGroups()) {
  return (widgets ?? []).filter((widget) => canSee(widget.options, viewer));
}

// Inside a layout group, object values are nested groups and anything else is that group's setting.
function filterNestedLayout(entry, visibleNames) {
  const result = {};
  for (const [key, value] of Object.entries(entry)) {
    if (!isGroupEntry(value)) {
      result[key] = value;
    } else {
      const inner = filterNestedLayout(value, visibleNames);
      if (visibleNames.has(key) || Object.values(inner).some(isGroupEntry)) result[key] = inner;
    }
  }
  return result;
}

// Keep only the layout entries of groups the user is shown (no hidden group's name or settings).
// Every top-level key is a group name.
export function filterLayout(layout, visibleNames) {
  if (!isGroupEntry(layout)) return layout;
  const result = {};
  for (const [key, value] of Object.entries(layout)) {
    const inner = isGroupEntry(value) ? filterNestedLayout(value, visibleNames) : value;
    if (visibleNames.has(key) || (isGroupEntry(inner) && Object.values(inner).some(isGroupEntry))) result[key] = inner;
  }
  return result;
}

// Group names (at any depth) present in filtered service and bookmark groups.
export function visibleGroupNames(serviceGroups, bookmarkGroups) {
  const names = new Set();
  const walk = (groups) =>
    (groups ?? []).forEach((group) => {
      names.add(group.name);
      walk(group.groups);
    });
  walk(serviceGroups);
  walk(bookmarkGroups);
  return names;
}
