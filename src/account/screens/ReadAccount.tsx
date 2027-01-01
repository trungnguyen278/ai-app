// SPDX-License-Identifier: MIT
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { useText } from '@/src/shared/catalog';
import { failureMessage } from '@/src/shared/cloud';
import { Button, Notice, RADIUS, Skeleton, SPACE, TYPE } from '@/src/shared/design';
import type { App } from '@/src/shared/protocols';
import { useOffline } from '@/src/shared/queries';

import { usePerson } from '../AccountProvider';

/** What `children` shows of the account once it is read: its shape until then, or why it could
 *  not be read. A read that fails later keeps it, under the screen's `Outdated`. */
export function ReadAccount({ children }: { children: (account: App.Account) => ReactNode }) {
  const text = useText();
  const account = usePerson();
  const offline = useOffline();
  if (account.isPending) {
    return (
      <View style={styles.part} accessibilityLabel={text('account.loading')}>
        <Skeleton width="60%" height={TYPE.title.lineHeight} radius={RADIUS.sm} />
        <Skeleton width="40%" height={TYPE.body.lineHeight} radius={RADIUS.sm} />
      </View>
    );
  }
  if (account.isLoadingError) {
    return (
      <View style={styles.part}>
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
    );
  }
  return children(account.data);
}

const styles = StyleSheet.create({
  part: { gap: SPACE.sm },
});
