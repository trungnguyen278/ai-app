// SPDX-License-Identifier: MIT
import { Stack, useLocalSearchParams } from 'expo-router';

import { JoinScreen } from '@/src/homes';
import { useText } from '@/src/shared/catalog';

/**
 * Joining a home: the path of an invitation's link, https://<the links' host>/join#, then the
 * code (the app API 1.16, Invitations), or the app's own, <scheme>://join#, then the code, which
 * the cloud's page opens (ai-platform's ADR-0022, decision 3). Expo Router routes either by its
 * path, without the origin of an https:// one, and gives the fragment as the `#` parameter. A
 * new link starts the screen afresh.
 */
export default function Join() {
  const text = useText();
  const { '#': link } = useLocalSearchParams<{ '#'?: string }>();
  return (
    <>
      <Stack.Screen options={{ title: text('join.title') }} />
      <JoinScreen key={link ?? ''} link={link} />
    </>
  );
}
