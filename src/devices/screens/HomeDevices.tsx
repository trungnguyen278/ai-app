// SPDX-License-Identifier: MIT
import { Link, router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { useText } from '@/src/shared/catalog';
import { failureMessage } from '@/src/shared/cloud';
import { Button, Notice, Press, RADIUS, Skeleton, SPACE, Text, TYPE } from '@/src/shared/design';
import type { App } from '@/src/shared/protocols';
import { useOffline } from '@/src/shared/queries';

import { started } from '../domain/updates';
import { useDevices } from '../services/devices';
import { useDeviceNames } from './names';

/**
 * A home's devices, on its screen, as Google's Home and Apple's Home show them there: each by
 * its name, and whether it is online, leading to its page. The owner and the members add one there
 * (ADR-0013 of ai-platform, decision 1).
 */
export function HomeDevices({ home }: { home: App.Home }) {
  const text = useText();
  const devices = useDevices(home.id);
  const offline = useOffline();
  return (
    <View style={styles.section}>
      <Text variant="heading">{text('devices.title')}</Text>
      {devices.isPending ? (
        <Skeleton width="50%" height={TYPE.body.lineHeight} radius={RADIUS.sm} />
      ) : devices.isLoadingError ? (
        // Nothing read yet. A read that fails later keeps the list, and the home's screen says
        // above it that it may be out of date.
        <View style={styles.section}>
          <Notice role="alert" ink="danger">
            {text(failureMessage(devices.error))}
          </Notice>
          <Button
            variant="secondary"
            label={text('devices.retry')}
            onPress={() => void devices.refetch()}
            disabled={offline}
          />
        </View>
      ) : devices.data.length === 0 ? (
        <Text ink="textMuted">{text('devices.empty')}</Text>
      ) : (
        <View>
          {devices.data.map((device) => (
            <Device key={device.id} homeId={home.id} device={device} />
          ))}
        </View>
      )}
      <Button
        variant="secondary"
        label={text('devices.add')}
        onPress={() => router.push(`/homes/${home.id}/devices/new`)}
      />
    </View>
  );
}

/**
 * A device in the home: its name, and whether it is online; or that it waits for someone in the
 * home to confirm it, which the cloud holds it for (the app API 1.21, Confirming a held device);
 * or that it needs an update, which the cloud requires, or is updating, as Apple's Home marks an
 * accessory that updates.
 */
function Device({ homeId, device }: { homeId: string; device: App.Device }) {
  const text = useText();
  const nameOf = useDeviceNames();
  const name = nameOf(device);
  const held = device.held === true;
  const required = device.update?.required === true;
  const install = device.update?.install;
  const status = text(
    held
      ? 'devices.held'
      : required
        ? 'devices.required'
        : install !== undefined && started(install)
          ? 'devices.updating'
          : device.connected
            ? 'devices.online'
            : 'devices.offline',
  );
  return (
    <Link href={`/homes/${homeId}/devices/${device.id}`} asChild>
      <Press feedback="light" accessibilityLabel={text('devices.row', { name, status })}>
        <View style={styles.device}>
          <Text>{name}</Text>
          <Text variant="caption" ink={held || required ? 'danger' : 'textMuted'}>
            {status}
          </Text>
        </View>
      </Press>
    </Link>
  );
}

const styles = StyleSheet.create({
  section: { gap: SPACE.md },
  device: { paddingVertical: SPACE.sm },
});
