// SPDX-License-Identifier: MIT
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useText } from '@/src/shared/catalog';
import { failureMessage } from '@/src/shared/cloud';
import { Button, Notice, RADIUS, Screen, Skeleton, SPACE, Text, TYPE } from '@/src/shared/design';
import { Outdated, useOffline } from '@/src/shared/queries';

import { usePerson, useSession } from '../AccountProvider';
import { ACCOUNT } from '../domain/keys';

/** The person signed in: their name and email, and signing out. */
export function AccountScreen() {
  const text = useText();
  const { session } = useSession();
  const account = usePerson();
  const [leaving, setLeaving] = useState(false);
  const offline = useOffline();
  return (
    <Screen scroll style={styles.page}>
      <Outdated reads={[{ queryKey: ACCOUNT }]} />
      {account.isPending ? (
        <View style={styles.person} accessibilityLabel={text('account.loading')}>
          <Skeleton width="60%" height={TYPE.title.lineHeight} radius={RADIUS.sm} />
          <Skeleton width="40%" height={TYPE.body.lineHeight} radius={RADIUS.sm} />
        </View>
      ) : account.isLoadingError ? (
        // Nothing read yet. A read that fails later keeps the person, under `Outdated`.
        <View style={styles.person}>
          <Notice role="alert" ink="danger">
            {text(failureMessage(account.error))}
          </Notice>
          <Button
            variant="secondary"
            label={text('account.retry')}
            onPress={() => void account.refetch()}
            disabled={offline}
          />
        </View>
      ) : (
        <View style={styles.person}>
          <Text variant="title">{account.data.display_name}</Text>
          {account.data.email !== undefined && <Text ink="textMuted">{account.data.email}</Text>}
        </View>
      )}
      <Button
        variant="secondary"
        label={text('account.sign_out')}
        busy={leaving}
        onPress={() => {
          setLeaving(true);
          void session.signOut();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { gap: SPACE.xxl },
  person: { gap: SPACE.sm },
});
