import cache from "memory-cache";
import { serverSideTranslations } from "next-i18next/pages/serverSideTranslations";

import { bookmarksResponse, servicesResponse, widgetsResponse } from "utils/config/api-response";
import { getSettings } from "utils/config/config";
import normalizeLanguage from "utils/language";
import createLogger from "utils/logger";
import { filterLayout, viewerKey, visibleGroupNames } from "utils/visibility";

// Homelab fork: one cached copy per set of user groups (utils/visibility).
const cachePrefix = "homepageDashboardData";
const cacheKey = () => `${cachePrefix}:${viewerKey()}`;

export function invalidateDashboardData() {
  cache
    .keys()
    .filter((key) => key.startsWith(cachePrefix))
    .forEach((key) => cache.del(key));
}

async function loadDashboardData() {
  const { providers, ...settings } = getSettings();
  const language = normalizeLanguage(settings.language);
  const [services, bookmarks, widgets, translations] = await Promise.all([
    servicesResponse(),
    bookmarksResponse(),
    widgetsResponse(),
    serverSideTranslations(language),
  ]);
  return {
    initialSettings: settings.layout
      ? { ...settings, layout: filterLayout(settings.layout, visibleGroupNames(services, bookmarks)) }
      : settings,
    fallback: {
      "/api/services": services,
      "/api/bookmarks": bookmarks,
      "/api/widgets": widgets,
      "/api/hash": false,
    },
    ...translations,
  };
}

export async function getDashboardData() {
  const key = cacheKey();
  let pending = cache.get(key);
  if (!pending) {
    pending = loadDashboardData().catch((error) => {
      if (cache.get(key) === pending) cache.del(key);
      throw error;
    });
    cache.put(key, pending);
  }
  try {
    return await pending;
  } catch (error) {
    createLogger("index").error(error);
    return {
      initialSettings: {},
      fallback: { "/api/services": [], "/api/bookmarks": [], "/api/widgets": [], "/api/hash": false },
      ...(await serverSideTranslations("en")),
    };
  }
}
