// SPDX-License-Identifier: MIT
import { Stack, useLocalSearchParams } from 'expo-router';

import { DropInHistoryScreen } from '@/src/dropins';
import { useText } from '@/src/shared/catalog';

/** A home's records of Drop Ins, apart from starting one. */
export default function DropInHistory() {
  const text = useText();
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <>
      <Stack.Screen options={{ title: text('dropins.history.title') }} />
      <DropInHistoryScreen homeId={id} />
    </>
  );
}
