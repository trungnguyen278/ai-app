// SPDX-License-Identifier: MIT
// The paths of the links that the cloud gives and that open the app (the app API 1.16,
// Invitations; ai-platform's ADR-0022, decision 3). They live in links.json, which the app's
// native configuration reads too, for the links that a build claims (app.config.ts, appLinks),
// and Expo Router opens each at the route of the same name under app/.
import data from './links.json';

/** The path of an invitation's link at the cloud's public pages, before #, then the code. */
export const JOIN_PATH: string = data.join;
