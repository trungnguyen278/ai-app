// SPDX-License-Identifier: MIT
import { Stack } from 'expo-router';

import { LanguagesScreen } from '@/src/account';
import { useText } from '@/src/shared/catalog';

/** The person's languages. */
export default function Languages() {
  const text = useText();
  return (
    <>
      <Stack.Screen options={{ title: text('account.languages') }} />
      <LanguagesScreen />
    </>
  );
}
