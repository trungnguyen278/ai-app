// SPDX-License-Identifier: MIT
import { useKeepAwake } from 'expo-keep-awake';
import { useEffect } from 'react';
import { AppState, StyleSheet, View } from 'react-native';

import { useText } from '@/src/shared/catalog';
import { failureMessage, relayWait, waitMessage } from '@/src/shared/cloud';
import { Button, Notice, Screen, SPACE, Text } from '@/src/shared/design';
import { goBack } from '@/src/shared/navigation';

import { endOf, refusalOf } from '../domain/offers';
import type { Call } from '../services/call';
import { useCall, useCalls } from './CallProvider';

/**
 * The person's Drop In, as Alexa's shows one (Amazon's help, "Use Drop In", read 2026-12-24): the
 * device's name, whether it is starting or under way, and the buttons to mute the microphone and
 * to hang up; then, once it has ended other than by the person, why.
 *
 * The Drop In lasts while its screen is shown, and the screen stays lit until it ends: leaving the
 * screen, or the app, hangs up. The app holds no call in the background, which takes a foreground
 * service on Android and CallKit on iOS, and so leaves no microphone open that the person forgot
 * (ADR-0012, decision 3).
 */
export function CallScreen({ homeId }: { homeId: string }) {
  const text = useText();
  const calls = useCalls();
  const call = useCall();
  useEffect(() => {
    const watching = AppState.addEventListener('change', (state) => {
      if (state === 'background') calls.hangUp();
    });
    return () => {
      watching.remove();
      calls.hangUp();
      calls.dismiss();
    };
  }, [calls]);
  const back = () => goBack(`/homes/${homeId}/drop-in`);

  if (call === null) {
    return (
      <Screen style={styles.page}>
        <Text ink="textMuted">{text('dropins.call.none')}</Text>
        <Button variant="secondary" label={text('dropins.call.done')} onPress={back} />
      </Screen>
    );
  }
  const { name } = call.callee;
  if (call.phase === 'ended') {
    return (
      <Screen style={styles.page}>
        <Text variant="title">{name}</Text>
        <Notice role="alert" ink={call.end.kind === 'refused' ? 'danger' : 'text'}>
          {ended(text, call)}
        </Notice>
        <Button variant="secondary" label={text('dropins.call.done')} onPress={back} />
      </Screen>
    );
  }
  const muted = call.phase === 'live' && call.muted;
  const status =
    call.phase === 'starting'
      ? 'dropins.call.starting'
      : call.phase === 'ending'
        ? 'dropins.call.ending'
        : muted
          ? 'dropins.call.muted'
          : 'dropins.call.live';
  return (
    <Screen style={styles.page}>
      <Awake />
      <View style={styles.who}>
        <Text variant="title">{name}</Text>
        <Notice role="status" ink="textMuted">
          {text(status, { name })}
        </Notice>
      </View>
      <View style={styles.actions}>
        {call.phase === 'live' && (
          <Button
            variant="secondary"
            label={text(muted ? 'dropins.call.unmute' : 'dropins.call.mute')}
            onPress={() => void calls.setMuted(!muted)}
          />
        )}
        <Button
          variant="danger"
          label={text('dropins.call.hang_up')}
          onPress={() => {
            calls.hangUp();
            back();
          }}
          disabled={call.phase === 'ending'}
        />
      </View>
    </Screen>
  );
}

/**
 * The screen kept lit while the Drop In starts, is under way or ends, and no longer once it has
 * ended: expo-keep-awake's hook lets the screen sleep again as it unmounts (expo-keep-awake 58.0.4,
 * `useKeepAwake`, read 2026-12-24).
 */
function Awake() {
  useKeepAwake();
  return null;
}

/** What the screen says of a Drop In that has ended: why the cloud refused it, with when to ask
 *  again past a rate (the app API 1.22), or why it ended. */
function ended(text: ReturnType<typeof useText>, call: Extract<Call, { phase: 'ended' }>): string {
  const { name } = call.callee;
  const { end } = call;
  if (end.kind === 'lost') return text('dropins.ended.lost', { name });
  if (end.kind === 'ended') return text(`dropins.ended.${endOf(end.reason)}`, { name });
  const wait = relayWait(end.error, 0);
  if (wait !== undefined) {
    const { id, count } = waitMessage(wait.seconds);
    return text(id, { count });
  }
  const refusal = refusalOf(end.error);
  return refusal === undefined
    ? text(failureMessage(end.error))
    : text(`dropins.refused.${refusal}`, { name });
}

const styles = StyleSheet.create({
  page: { gap: SPACE.xl },
  who: { gap: SPACE.sm },
  actions: { gap: SPACE.md },
});
