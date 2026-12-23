// SPDX-License-Identifier: MIT
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { useText } from '@/src/shared/catalog';
import { failureMessage, Refused } from '@/src/shared/cloud';
import { Button, haptic, Notice, Screen, SPACE, Text, TextField } from '@/src/shared/design';
import { goBack } from '@/src/shared/navigation';
import { refusedForStrays } from '@/src/shared/names';
import { accepts, type App } from '@/src/shared/protocols';
import { Outdated, useOffline } from '@/src/shared/queries';

import { HOMES_READ } from '../domain/keys';
import { useAddProfile } from '../services/homes';
import { OneHome } from './OneHome';

/**
 * A profile: a person in the home who never signs in, as Home Assistant's people without a
 * login (ai-platform ADR-0009, decision 4). The owner or an admin gives their name.
 */
export function AddProfileScreen({ homeId }: { homeId: string }) {
  return <OneHome homeId={homeId}>{(home) => <AddProfile home={home} />}</OneHome>;
}

function AddProfile({ home }: { home: App.Home }) {
  const text = useText();
  const add = useAddProfile(home.id);
  const offline = useOffline();
  const [name, setName] = useState('');
  const [fault, setFault] = useState<string>();

  function submit() {
    // The keyboard's key too, as the button: a change only asks the cloud.
    if (offline) return;
    const chosen = name.trim();
    if (!accepts('name', chosen)) {
      haptic('error');
      setFault(
        text(
          refusedForStrays(chosen)
            ? 'homes.profile.name.hidden_characters'
            : 'homes.profile.name.error',
        ),
      );
      return;
    }
    setFault(undefined);
    add.mutate(chosen, {
      onSuccess: () => {
        haptic('success');
        goBack(`/homes/${home.id}`);
      },
      onError: () => haptic('error'),
    });
  }

  const failure =
    add.error === null
      ? undefined
      : add.error instanceof Refused && add.error.is('member_limit_reached')
        ? text('homes.profile.limit')
        : text(failureMessage(add.error));

  return (
    <Screen scroll style={styles.page}>
      <Outdated reads={[HOMES_READ]} />
      <Text ink="textMuted">{text('homes.profile.lead', { home: home.name })}</Text>
      <TextField
        testID="profile-name"
        label={text('homes.profile.name')}
        kind="name"
        value={name}
        onChangeText={setName}
        error={fault}
        returnKeyType="done"
        onSubmitEditing={submit}
        disabled={add.isPending}
      />
      <Button
        label={text('homes.profile.submit')}
        onPress={submit}
        busy={add.isPending}
        disabled={offline}
      />
      {failure !== undefined && (
        <Notice role="alert" ink="danger">
          {failure}
        </Notice>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { gap: SPACE.xl },
});
