// SPDX-License-Identifier: MIT
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { useWaits } from '@/src/account';
import { useText } from '@/src/shared/catalog';
import { asksToWait, failureMessage, Refused, relayWait } from '@/src/shared/cloud';
import { Button, haptic, Notice, SPACE, Text } from '@/src/shared/design';
import type { App } from '@/src/shared/protocols';
import { useOffline } from '@/src/shared/queries';

import { late, unknownOutcome, type Outcome } from '../domain/later';
import { useOpenSetup } from '../services/devices';
import { useWait, WaitNotice } from './wait';

type Translate = ReturnType<typeof useText>;

/**
 * The device's Wi-Fi network, among its settings, as Alexa's app keeps "Change or remove a Wi-Fi
 * network" in a device's settings, and Google Home Wi-Fi in a device's information (Amazon,
 * "Update the Wi-Fi Settings for Your Echo Device"; Google Nest Help, "Connect your Nest or Home
 * devices to a new Wi-Fi network"; both read 2026-12-25), for a device that opens set-up on
 * request (the app API 1.19, Opening set-up):
 * - connected, the request, which opens set-up on the device, with a code on its screen, and then
 *   set-up for this device, by it; with no question first, as neither asks one, since the request
 *   changes nothing on the device but what it offers;
 * - set-up open already, going on with it;
 * - not connected, or once the cloud says so (`device_not_connected`), how set-up opens there:
 *   by itself, once its network has been lost for a while, or on the device; and set-up, by it.
 *   While its reads show it connected, as they may still after the refusal (ai-cloud#81) or once
 *   it is back, the request may be tried again, as a request that failed offers to retry it
 *   (Material Components for Android, Snackbar, read 2026-12-25).
 *
 * A request refused past a rate says when to ask again, and is offered again only then, even on
 * the page opened again meanwhile (the app API 1.22, How often a device is asked).
 */
export function Network({
  home,
  device,
  name,
  onLater,
}: {
  home: App.Home;
  device: App.Device;
  name: string;
  /** A request's outcome may come later, as the device reports it: the page reads it a while. */
  onLater?: (outcome: Outcome) => void;
}) {
  const text = useText();
  const offline = useOffline();
  const request = useOpenSetup(home.id, device.id);
  const waits = useWaits();
  const wait = useWait(device.id, 'openSetup');
  const waiting = wait !== undefined;
  const { setup } = device;
  // A refusal that took set-up away, such as a device that no longer opens it on request, still
  // says so.
  if (setup === undefined && !request.isError) return null;
  const setUp = () => router.push(`/homes/${home.id}/devices/${device.id}/network`);
  // The cloud found it not connected, as it may be once its network is lost: the page says so.
  const unreached = request.error instanceof Refused && request.error.is('device_not_connected');
  const away = !device.connected || unreached;

  function open() {
    request.mutate(undefined, {
      onSuccess: (answer) => {
        haptic('success');
        if (answer.setup?.open === true) setUp();
      },
      onError: (error) => {
        haptic('error');
        const refused = relayWait(error, Date.now());
        if (refused !== undefined) waits.hold(device.id, 'openSetup', refused);
        if (unknownOutcome(error)) onLater?.({ kind: 'unanswered' });
      },
    });
  }

  return (
    <View testID="network" style={styles.section}>
      <Text variant="heading">{text('devices.network.title')}</Text>
      {setup === undefined ? null : away ? (
        <>
          {unreached ? (
            <Notice role="status">{text('devices.network.away', { name })}</Notice>
          ) : (
            <Text>{text('devices.network.away', { name })}</Text>
          )}
          <Button variant="secondary" label={text('devices.network.set_up')} onPress={setUp} />
          {unreached && device.connected && (
            <Button
              variant="secondary"
              label={text('devices.network.retry')}
              onPress={open}
              disabled={offline || waiting}
            />
          )}
        </>
      ) : setup.open ? (
        <>
          <Text>{text('devices.network.open', { name })}</Text>
          <Button variant="secondary" label={text('devices.network.continue')} onPress={setUp} />
        </>
      ) : (
        <>
          <Text>{text('devices.network.detail', { name })}</Text>
          <Button
            variant="secondary"
            label={text('devices.network.change')}
            onPress={open}
            busy={request.isPending}
            disabled={offline || waiting}
          />
        </>
      )}
      {wait !== undefined && <WaitNotice wait={wait} />}
      {request.isError && !unreached && !asksToWait(request.error) && (
        <Notice role="alert" ink="danger">
          {refusal(text, request.error, name)}
        </Notice>
      )}
    </View>
  );
}

/** What the page says of `error`, which the request met. */
function refusal(text: Translate, error: Error, name: string): string {
  if (error instanceof Refused) {
    if (error.is('device_unsupported')) {
      return text('devices.network.refused.device_unsupported', { name });
    }
    if (error.is('role_required')) return text('devices.device.not_allowed');
  }
  // Whatever came instead of the device's answer, the page follows the device, and says so.
  if (late(error)) return text('devices.network.refused.timeout', { name });
  if (unknownOutcome(error)) return text('devices.network.refused.unanswered', { name });
  return text(failureMessage(error));
}

const styles = StyleSheet.create({
  section: { gap: SPACE.md },
});
