// SPDX-License-Identifier: MIT
import { Stack, useLocalSearchParams } from 'expo-router';

import { CallScreen } from '@/src/dropins';
import { useText } from '@/src/shared/catalog';

/** The person's Drop In under way: leaving it hangs up. */
export default function Call() {
  const text = useText();
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <>
      <Stack.Screen options={{ title: text('dropins.call.title') }} />
      <CallScreen homeId={id} />
    </>
  );
}
