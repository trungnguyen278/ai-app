# 0011 — The links a build claims: one setting for each build, one file for the paths

- **Status:** Accepted (delegated to the developer, 2026-12-23)
- **Date:** 2026-12-23

## Context

- **ai-platform ADR-0022:** an invitation's link is `https://<host>/join#<code>` at the cloud's public pages, whose files that open the app name the production app alone (decision 3), and "the development app claims no host" (decision 5).
- **ai-app#60** built it from `[cloud].links_host`, or `AI_APP_LINKS_HOST`, which no committed file sets: the development app claimed no host only because nobody had set one for its build. The review of ai-app#59 and #60 named it: decision 5 "holds only by default".
- **`/join` was written twice:** in `app.config.ts`, for the intent filter, and in the simulated cloud, for each invitation's `join_url`.
- **`app.config.ts` already shares a JSON file with the app:** the design system's `palette.json`, for the splash screen's colours.

## Decision

1. **`[app].claims_links`,** a required setting: true in `config/base.toml`, false in the development environment, beside the development app's own identifiers. A build whose `claims_links` is false and that has a links' host is refused when its configuration is loaded, so decision 5 holds by a check.
2. **The paths of the cloud's links live once,** in `src/shared/cloud/links.json`, which `app.config.ts` reads for what a build claims (`appLinks`), and the app through `links.ts` (`JOIN_PATH`), for the simulated cloud's links, as `palette.json` is shared.

## Alternatives considered

| Alternative | Why not |
|---|---|
| Ignoring the links' host in the development app | A setting that does nothing hides a mistake; the configuration refuses what it cannot honour, as SEC-1 refuses an `http://` cloud beyond a developer's machine |
| Telling the development app by its identifier's `.dev` | A rule on a value that waits on the owner (ADR-0022, decision 4), and written nowhere a reader of the configuration would look |
| A TypeScript module that `app.config.ts` imports | The configuration would load app code; a JSON file holds the value alone, as `palette.json` does |

## Consequences

- Positive: the development app cannot claim the release's links, whatever a machine sets; the join path changes in one place.
- Negative / accepted trade-offs: none found.
- Follow-up: none.

## References

- [ai-platform ADR-0022](https://github.com/trungnguyen278/ai-platform/blob/main/docs/decisions/0022-hostnames.md), decisions 3 to 5.
- The review of ai-app#59 and #60, item 3.
