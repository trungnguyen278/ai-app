// SPDX-License-Identifier: MIT
import { Stack } from 'expo-router';

import { SimulatedPhonesScreen } from '@/src/account';
import { useText } from '@/src/shared/catalog';

/** A page of the studio, which opens in the development app only (app/_layout.tsx). */
export default function PhonesPage() {
  const text = useText();
  return (
    <>
      <Stack.Screen options={{ title: text('studio.phones') }} />
      <SimulatedPhonesScreen />
    </>
  );
}
