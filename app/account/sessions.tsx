// SPDX-License-Identifier: MIT
import { Stack } from 'expo-router';

import { SessionsScreen } from '@/src/account';
import { useText } from '@/src/shared/catalog';

/** Where the person is signed in. */
export default function Sessions() {
  const text = useText();
  return (
    <>
      <Stack.Screen options={{ title: text('account.sessions') }} />
      <SessionsScreen />
    </>
  );
}
