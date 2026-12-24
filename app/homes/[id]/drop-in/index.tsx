// SPDX-License-Identifier: MIT
import { Stack, useLocalSearchParams } from 'expo-router';

import { DropInScreen } from '@/src/dropins';
import { useText } from '@/src/shared/catalog';

/** Dropping in on one of a home's devices. */
export default function DropIn() {
  const text = useText();
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <>
      <Stack.Screen options={{ title: text('dropins.title') }} />
      <DropInScreen homeId={id} />
    </>
  );
}
