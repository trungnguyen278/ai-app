// SPDX-License-Identifier: MIT
import { Link, router } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { useText } from '@/src/shared/catalog';
import { failureMessage } from '@/src/shared/cloud';
import {
  Appear,
  Button,
  Glow,
  haptic,
  HERO,
  Notice,
  Press,
  RADIUS,
  Screen,
  Skeleton,
  SPACE,
  Text,
  TYPE,
  useTheme,
  VIEW_BLEND,
} from '@/src/shared/design';
import type { App } from '@/src/shared/protocols';
import { Outdated, useLoadingError, useOffline, useReadSinceOpened } from '@/src/shared/queries';

import { HOMES, homeReads } from '../domain/keys';
import { hasAccount, roleOf } from '../domain/people';
import { mayManage } from '../domain/permissions';
import { useHomes, useInvitations, useMembers, useRevokeInvitation } from '../services/homes';

/** What other modules show of a home on its screen, above its people. */
export type HomeSection = (home: App.Home) => ReactNode;

/**
 * The home the person is in: `homeId`, or their first. As in Google's Home, the main screen is
 * one home, and the others are a step away. With none yet, a new owner is welcomed. `devices`
 * shows the home's devices: the routes give it, since the devices module builds on this one.
 */
export function HomeScreen({ homeId, devices }: { homeId?: string; devices?: HomeSection }) {
  const text = useText();
  const offline = useOffline();
  const homes = useHomes();
  // The home the screen is about: the one named, or the person's first.
  const named =
    homeId === undefined ? homes.data?.[0] : homes.data?.find((each) => each.id === homeId);
  // A list read since the screen began to show the home the route names, which lacks it, says
  // that the person left it: the screen shows their first home, which a read that fails later
  // keeps. A list without any home says that the person has none. Until such a read, a list
  // from before says neither: the screen's shape, as while the first read is under way.
  const lacks = homes.data !== undefined && named === undefined;
  const readSince = useReadSinceOpened(homes, homeId, lacks, HOMES);
  if (homes.isPending || (lacks && !readSince && !homes.isError)) {
    return (
      <Screen style={styles.view}>
        <View accessibilityLabel={text('homes.loading')} style={styles.heading}>
          <Skeleton width="70%" height={TYPE.title.lineHeight} radius={RADIUS.sm} />
          <Skeleton width="30%" height={TYPE.body.lineHeight} radius={RADIUS.sm} />
        </View>
      </Screen>
    );
  }
  // The error page is for a screen with nothing to show: no read yet, or a list read before the
  // home was in it, such as one just joined, which a failed read cannot tell from no home. A read
  // that fails once the home is known keeps the screen, which says above it that it may be out
  // of date (TanStack Query's `isLoadingError` and `isRefetchError`), and so does one that
  // fails once a list read since the screen opened showed the person's first home in its place.
  // The welcome, which says that the person has no home, gives way to why.
  const left = readSince && (homes.data?.length ?? 0) > 0;
  if (homes.isLoadingError || (named === undefined && homes.isRefetchError && !left)) {
    return (
      <Screen style={styles.view}>
        <Notice role="alert" ink="danger">
          {text(failureMessage(homes.error))}
        </Notice>
        <Button
          variant="secondary"
          label={text('homes.retry')}
          busy={homes.isFetching}
          onPress={() => void homes.refetch()}
          disabled={offline}
        />
      </Screen>
    );
  }
  if (homes.data.length === 0) {
    return <Welcome />;
  }
  const home = named ?? homes.data[0];
  // Keyed by the home: what its parts keep, such as why a read failed, is of that home alone.
  return <HomeView key={home.id} home={home} others={homes.data.length > 1} devices={devices} />;
}

/**
 * No home yet: a rare moment, met by a new owner. The robot's light breathes, a welcome arrives
 * under it, and the thing to do is to create a home, or to join one with an invitation.
 */
function Welcome() {
  const text = useText();
  const { color } = useTheme();
  return (
    <Screen style={styles.welcome}>
      <Appear index={0}>
        <View style={styles.light}>
          <Glow testID="home-light" size={HERO} breathing style={StyleSheet.absoluteFill} />
          {/* The light's source, bright at the heart of its halo. */}
          <Animated.View
            aria-hidden
            style={[styles.source, { backgroundColor: color.glow }, VIEW_BLEND]}
          />
        </View>
      </Appear>
      <Appear index={1}>
        <Text variant="display" style={styles.centred}>
          {text('homes.welcome')}
        </Text>
      </Appear>
      <Appear index={2}>
        <Text ink="textMuted" style={styles.centred}>
          {text('homes.empty')}
        </Text>
      </Appear>
      <Appear index={3}>
        <View style={styles.actions}>
          <Button label={text('homes.create')} onPress={() => router.push('/homes/new')} />
          <Button
            variant="secondary"
            label={text('homes.join')}
            onPress={() => router.push('/join')}
          />
        </View>
      </Appear>
    </Screen>
  );
}

/**
 * One home: its name, the person's role in it, its devices, and the people in it. Its owner and
 * admins also see the invitations not yet used, and invite people or add profiles.
 */
function HomeView({
  home,
  others,
  devices,
}: {
  home: App.Home;
  others: boolean;
  devices?: HomeSection;
}) {
  const text = useText();
  const members = useMembers(home.id);
  const manages = mayManage(home.role);
  return (
    <Screen scroll style={styles.view}>
      {/* One notice for every read of the home: its devices' too, which another module reads. */}
      <Outdated reads={homeReads(home.id)} />
      <View style={styles.heading}>
        <Text variant="title">{home.name}</Text>
        <Text ink="textMuted">{text(`homes.role.${roleOf(home.role)}`)}</Text>
      </View>
      {devices?.(home)}
      <View style={styles.section}>
        <Text variant="heading">{text('homes.people')}</Text>
        {members.isPending ? (
          <Skeleton width="50%" height={TYPE.body.lineHeight} radius={RADIUS.sm} />
        ) : members.isLoadingError ? (
          <Unread error={members.error} onRetry={() => void members.refetch()} />
        ) : (
          <View>
            {members.data.map((member) => (
              <Person key={member.id} homeId={home.id} member={member} />
            ))}
          </View>
        )}
        {manages && (
          <View style={styles.actions}>
            <Button
              variant="secondary"
              label={text('homes.invite')}
              onPress={() => router.push(`/homes/${home.id}/invite`)}
            />
            <Button
              variant="secondary"
              label={text('homes.add_profile')}
              onPress={() => router.push(`/homes/${home.id}/profiles/new`)}
            />
          </View>
        )}
      </View>
      {manages && <Invitations homeId={home.id} />}
      <Button
        variant="secondary"
        label={text(others ? 'homes.switch' : 'homes.more')}
        onPress={() => router.push('/homes')}
      />
    </Screen>
  );
}

/**
 * The invitations not yet used, each with who made it and when it expires, to revoke. Revoking
 * takes no confirmation: a new link is a tap away.
 */
function Invitations({ homeId }: { homeId: string }) {
  const text = useText();
  const invitations = useInvitations(homeId);
  const revoke = useRevokeInvitation(homeId);
  const offline = useOffline();
  // Why their first read failed, which stays while Try again reads them again.
  const unread = useLoadingError(invitations);
  if (unread === undefined && (invitations.isPending || invitations.data?.length === 0)) {
    return null;
  }
  return (
    <View style={styles.section}>
      <Text variant="heading">{text('homes.invitations')}</Text>
      {unread !== undefined ? (
        <Unread
          error={unread}
          busy={invitations.isFetching}
          onRetry={() => void invitations.refetch()}
        />
      ) : (
        invitations.data?.map((invitation) => {
          const which = { name: invitation.invited_by, time: new Date(invitation.expire_time) };
          return (
            <View key={invitation.id} style={styles.row}>
              <View style={styles.grow}>
                <Text>{text('homes.invitation.from', which)}</Text>
                <Text variant="caption" ink="textMuted">
                  {text('homes.invitation.expires', which)}
                </Text>
              </View>
              <Button
                variant="plain"
                label={text('homes.invitation.revoke')}
                accessibilityLabel={text('homes.invitation.revoke.which', which)}
                busy={revoke.isPending && revoke.variables === invitation.id}
                disabled={offline}
                onPress={() =>
                  revoke.mutate(invitation.id, {
                    onSuccess: () => haptic('success'),
                    onError: () => haptic('error'),
                  })
                }
              />
            </View>
          );
        })
      )}
      {revoke.isError && (
        <Notice role="alert" ink="danger">
          {text(failureMessage(revoke.error))}
        </Notice>
      )}
    </View>
  );
}

/**
 * A part of the home's screen whose first read failed, so that it has nothing to show: why, and
 * a way to read it again, `busy` while it reads, for a part that stays meanwhile (the people's
 * gives way to their skeleton). A read that fails later keeps what the part shows (`Outdated`).
 */
function Unread({ error, busy, onRetry }: { error: Error; busy?: boolean; onRetry: () => void }) {
  const text = useText();
  const offline = useOffline();
  return (
    <View style={styles.section}>
      <Notice role="alert" ink="danger">
        {text(failureMessage(error))}
      </Notice>
      <Button
        variant="secondary"
        label={text('homes.retry')}
        busy={busy}
        onPress={onRetry}
        disabled={offline}
      />
    </View>
  );
}

/** A person in the home: their name there, and their role, or that they never sign in. */
function Person({ homeId, member }: { homeId: string; member: App.Member }) {
  const text = useText();
  const name = member.current
    ? text('homes.member.you', { name: member.display_name })
    : member.display_name;
  const what = hasAccount(member.kind)
    ? text(`homes.role.${roleOf(member.role)}`)
    : text('homes.kind.profile');
  return (
    <Link href={`/homes/${homeId}/people/${member.id}`} asChild>
      <Press feedback="light" accessibilityLabel={text('homes.member.row', { name, what })}>
        <View style={styles.person}>
          <Text>{name}</Text>
          <Text variant="caption" ink="textMuted">
            {what}
          </Text>
        </View>
      </Press>
    </Link>
  );
}

const styles = StyleSheet.create({
  welcome: { alignItems: 'center', justifyContent: 'center', gap: SPACE.lg },
  light: { width: HERO, height: HERO, alignItems: 'center', justifyContent: 'center' },
  source: { width: SPACE.xl, height: SPACE.xl, borderRadius: RADIUS.full },
  centred: { textAlign: 'center' },
  view: { gap: SPACE.xxl },
  heading: { gap: SPACE.xs },
  section: { gap: SPACE.md },
  actions: { gap: SPACE.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACE.md },
  grow: { flex: 1 },
  person: { paddingVertical: SPACE.sm },
});
