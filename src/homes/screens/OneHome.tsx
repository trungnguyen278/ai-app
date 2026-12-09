// SPDX-License-Identifier: MIT
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { useText } from '@/src/shared/catalog';
import { failureMessage } from '@/src/shared/cloud';
import { Button, Notice, RADIUS, Screen, Skeleton, SPACE, Text, TYPE } from '@/src/shared/design';
import type { App } from '@/src/shared/protocols';

import { useHomes } from '../services/homes';

/**
 * A screen about one of the person's homes, once it is read: until then the shape of a page,
 * and what went wrong if it could not be, or that the person is not in that home.
 */
export function OneHome({
  homeId,
  children,
}: {
  homeId: string;
  children: (home: App.Home) => ReactNode;
}) {
  const text = useText();
  const homes = useHomes();
  if (homes.isPending) {
    return (
      <Screen style={styles.page}>
        <View accessibilityLabel={text('homes.loading')} style={styles.page}>
          <Skeleton width="80%" height={TYPE.body.lineHeight} radius={RADIUS.sm} />
          <Skeleton width="60%" height={TYPE.body.lineHeight} radius={RADIUS.sm} />
        </View>
      </Screen>
    );
  }
  const home = homes.data?.find((each) => each.id === homeId);
  // A read that fails once the home is known keeps the page, which a later read brings up to
  // date: a screen in use, such as a device's set-up, is not lost to one failure. One that fails
  // over a list read before the home was in it, such as one just joined, shows why: a failed
  // read cannot tell it from a home the person left.
  if (homes.isLoadingError || (home === undefined && homes.isRefetchError)) {
    return (
      <Screen style={styles.page}>
        <Notice role="alert" ink="danger">
          {text(failureMessage(homes.error))}
        </Notice>
        <Button
          variant="secondary"
          label={text('homes.retry')}
          busy={homes.isFetching}
          onPress={() => void homes.refetch()}
        />
      </Screen>
    );
  }
  if (home === undefined) {
    return (
      <Screen style={styles.page}>
        <Text ink="textMuted">{text('homes.missing')}</Text>
      </Screen>
    );
  }
  return children(home);
}

const styles = StyleSheet.create({
  page: { gap: SPACE.md },
});
