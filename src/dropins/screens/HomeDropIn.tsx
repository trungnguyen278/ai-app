// SPDX-License-Identifier: MIT
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { useDevices } from '@/src/devices';
import { useText } from '@/src/shared/catalog';
import { Button, SPACE, Text } from '@/src/shared/design';
import type { App } from '@/src/shared/protocols';

import { offerOf } from '../domain/offers';

/**
 * Drop In, on a home's screen, below its devices: the app has no Communicate tab, where Alexa's app
 * starts one and keeps its history in Recents (Amazon's help, "Use Drop In" and "Calling and Drop
 * In History", read 2026-12-24), and the home is where its devices are (ADR-0012, decision 2).
 * "Drop In" shows while one of the devices takes it, and the history always: the records stay
 * reachable once no device takes one, its switch off or the device gone.
 */
export function HomeDropIn({ home }: { home: App.Home }) {
  const text = useText();
  const devices = useDevices(home.id);
  const offered = devices.data?.some((device) => offerOf(device) !== undefined) === true;
  return (
    <View style={styles.section}>
      <Text variant="heading">{text('dropins.title')}</Text>
      <Text ink="textMuted">{text('dropins.home.lead')}</Text>
      {offered ? (
        <Button
          variant="secondary"
          label={text('dropins.home.open')}
          onPress={() => router.push(`/homes/${home.id}/drop-in`)}
        />
      ) : (
        devices.data !== undefined && (
          <Text variant="caption" ink="textMuted">
            {text('dropins.home.none')}
          </Text>
        )
      )}
      <Button
        variant="secondary"
        label={text('dropins.home.history')}
        onPress={() => router.push(`/homes/${home.id}/drop-in/history`)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: SPACE.md },
});
