// SPDX-License-Identifier: MIT
// An invitation's link, which the cloud gives (the app API 1.16, Invitations): its public
// pages' address, then /join#, then the code; or the app's own, <scheme>://join#, then the code,
// which the cloud's page opens (ai-platform's ADR-0022, decision 3). The code is the fragment,
// which a browser keeps from every server and log.
import { accepts } from '@/src/shared/protocols';

/** The code in what a person pasted or a link brought: a whole link, or the code alone. */
export function codeIn(text: string): string | null {
  const trimmed = text.trim();
  const mark = trimmed.lastIndexOf('#');
  const code = mark < 0 ? trimmed : trimmed.slice(mark + 1);
  return accepts('invitation_code', code) ? code : null;
}
