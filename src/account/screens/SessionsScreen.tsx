// SPDX-License-Identifier: MIT
import { Alert, StyleSheet, View } from 'react-native';

import { useText } from '@/src/shared/catalog';
import { failureMessage } from '@/src/shared/cloud';
import {
  Button,
  haptic,
  Notice,
  RADIUS,
  Screen,
  Skeleton,
  SPACE,
  Text,
  TYPE,
} from '@/src/shared/design';
import { shown } from '@/src/shared/names';
import type { App } from '@/src/shared/protocols';
import { Outdated, useOffline } from '@/src/shared/queries';

import { SESSIONS } from '../domain/keys';
import { arranged } from '../domain/sessions';
import { useEndSessions, useSessions, type Ending } from '../services/account';

/**
 * Where the person is signed in, as Google's account lists its devices ("See devices with account
 * access", support.google.com/accounts/answer/3067630, read 2027-01-01): this phone first, then
 * the others by their last use, to sign one out, such as a phone lost, or all of them. It asks no
 * fresh sign-in (ai-cloud's ADR-0024, decision 4).
 */
export function SessionsScreen() {
  const text = useText();
  const sessions = useSessions();
  const offline = useOffline();
  return (
    <Screen scroll style={styles.page}>
      <Outdated reads={[{ queryKey: SESSIONS }]} />
      {sessions.isPending ? (
        <View style={styles.part} accessibilityLabel={text('account.sessions.loading')}>
          <Skeleton width="60%" height={TYPE.body.lineHeight} radius={RADIUS.sm} />
          <Skeleton width="40%" height={TYPE.caption.lineHeight} radius={RADIUS.sm} />
        </View>
      ) : sessions.isLoadingError ? (
        <View style={styles.part}>
          <Notice role="alert" ink="danger">
            {text(failureMessage(sessions.error))}
          </Notice>
          <Button
            variant="secondary"
            label={text('account.retry')}
            onPress={() => void sessions.refetch()}
            disabled={offline}
          />
        </View>
      ) : (
        <Places sessions={arranged(sessions.data)} />
      )}
    </Screen>
  );
}

/** The sessions read. Signing out is confirmed first, in the phone's own dialog. */
function Places({ sessions }: { sessions: readonly App.Session[] }) {
  const text = useText();
  const offline = useOffline();
  // One mutation for one session and for all the others, so that they go one at a time.
  const end = useEndSessions();
  const asked = end.isPending ? end.variables : undefined;
  const ending = asked === 'others' ? asked : asked?.id;
  const device = (session: App.Session) =>
    shown(session.label ?? '') || text('account.sessions.unnamed');
  const others = sessions.filter((session) => !session.current);

  function confirm(ending: Ending, title: string, message: string) {
    Alert.alert(title, message, [
      { text: text('account.cancel'), style: 'cancel' },
      {
        text: text('account.sessions.end'),
        style: 'destructive',
        onPress: () =>
          end.mutate(ending, {
            onSuccess: () => haptic('success'),
            onError: () => haptic('error'),
          }),
      },
    ]);
  }

  return (
    <>
      {end.isSuccess && (
        <Notice key={end.submittedAt} role="status">
          {end.variables === 'others'
            ? text('account.sessions.others_ended')
            : text('account.sessions.ended', { device: device(end.variables) })}
        </Notice>
      )}
      {end.isError && (
        <Notice key={end.submittedAt} role="alert" ink="danger">
          {text(failureMessage(end.error))}
        </Notice>
      )}
      {sessions.map((session) => {
        const which = { device: device(session), time: new Date(session.last_use_time) };
        return (
          <View key={session.id} style={styles.item}>
            <View style={styles.grow}>
              <Text>{which.device}</Text>
              {session.current && (
                <Text variant="caption" ink="accent">
                  {text('account.sessions.this')}
                </Text>
              )}
              <Text variant="caption" ink="textMuted">
                {text('account.sessions.last_use', which)}
              </Text>
            </View>
            {!session.current && (
              <Button
                variant="plain"
                label={text('account.sessions.end')}
                accessibilityLabel={text('account.sessions.end.which', which)}
                onPress={() =>
                  confirm(
                    session,
                    text('account.sessions.end.title'),
                    text('account.sessions.end.message', which),
                  )
                }
                busy={ending === session.id}
                disabled={offline || (ending !== undefined && ending !== session.id)}
              />
            )}
          </View>
        );
      })}
      {others.length === 0 ? (
        <Text ink="textMuted">{text('account.sessions.only')}</Text>
      ) : (
        <Button
          variant="secondary"
          label={text('account.sessions.end_others')}
          onPress={() =>
            confirm(
              'others',
              text('account.sessions.end_others.title'),
              text('account.sessions.end_others.message'),
            )
          }
          busy={ending === 'others'}
          disabled={offline || (ending !== undefined && ending !== 'others')}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  page: { gap: SPACE.xl },
  part: { gap: SPACE.sm },
  item: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  grow: { flex: 1 },
});
