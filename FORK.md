# The-Glassy/homepage

A fork of [gethomepage/homepage](https://github.com/gethomepage/homepage) for the Smartie homelab dashboard, based on
the upstream tag **v2.11.0** (`97a69822f95b7ca62e8f1b1e6f551875b92433c0`), on branch `homelab`. It is licensed like
upstream under GPL-3.0 ([LICENSE](LICENSE)). All upstream notices are kept, and our changes are GPL-3.0 and public here.

It adds one thing: per-group visibility for OIDC sign-in, filtered on the server
([docs](docs/installation/index.md#per-group-visibility-the-glassyhomepage-fork)). These changes were prepared by
Glassy, an AI agent working for the homelab, and reviewed in the homelab's pull request. They are not submitted
upstream: upstream's [AGENTS.md](AGENTS.md) and contribution rules apply to anything offered there.

| File                                  | Change                                                                                                                                                                 |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/utils/visibility.js`             | new: the viewer's groups per request (AsyncLocalStorage) and the filters                                                                                               |
| `src/utils/auth.js`                   | the guards run each API handler and the page's props with the session's groups                                                                                         |
| `src/pages/api/auth/[...nextauth].js` | the groups claim goes into the encrypted session token at sign-in; `HOMEPAGE_OIDC_ID_TOKEN_ALG` (Kanidm signs ES256)                                                   |
| `src/utils/config/service-helpers.js` | configured and discovered services are filtered where they are loaded                                                                                                  |
| `src/utils/config/api-response.js`    | bookmarks filtered; a layout entry's `groups` list is not a nested group                                                                                               |
| `src/utils/config/widget-helpers.js`  | info widgets filtered (their indexes stay those of widgets.yaml)                                                                                                       |
| `src/utils/config/dashboard.js`       | one cached dashboard per group set; the layout only names shown groups                                                                                                 |
| tests                                 | `src/utils/visibility.test.js`, `src/utils/auth.visibility.test.js`, `src/__tests__/visibility/routes.test.js`, `src/__tests__/pages/api/auth/nextauth-groups.test.js` |

Rebase: `git fetch upstream --tags && git rebase --onto <new tag> v2.11.0 homelab`, then `pnpm test` and `pnpm lint`.
The homelab pins the resulting commit (Smartie-Team/homelab, `ansible/roles/svc_dash`).
