// SPDX-License-Identifier: MIT
import { Stack, useLocalSearchParams } from 'expo-router';

import { useText } from '@/src/shared/catalog';
import { SetupScreen } from '@/src/setup';

/** Set-up again on a device of the home, opened from its page, to give it another Wi-Fi network. */
export default function DeviceNetwork() {
  const text = useText();
  const { id, deviceId } = useLocalSearchParams<{ id: string; deviceId: string }>();
  return (
    <>
      <Stack.Screen options={{ title: text('setup.change.title') }} />
      <SetupScreen homeId={id} deviceId={deviceId} />
    </>
  );
}
