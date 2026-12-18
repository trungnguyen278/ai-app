// SPDX-License-Identifier: MIT
// What a session is called in the person's list of their sessions: the phone's model, such as
// "Pixel 8" (the app API, The exchange).
import { accepts } from '@/src/shared/protocols';

// Fixed by the app API's schema: $defs/label, maxLength.
const SESSION_LABEL_MAX = 100;

/**
 * The label for a phone of `model`, trimmed and cut to what the schema allows: none if it is empty,
 * or if it breaks the rules of a name (the app API's Names, `$defs/label`), which the cloud refuses
 * with `invalid_request`. Nobody typed it, so the app sends none, as the cloud keeps none for a label
 * that shows nothing (ai-platform's ADR-0021, decision 2).
 */
export function sessionLabel(model: string | null | undefined): string | undefined {
  const label = [...(model ?? '').trim()].slice(0, SESSION_LABEL_MAX).join('');
  return label !== '' && accepts('label', label) ? label : undefined;
}
