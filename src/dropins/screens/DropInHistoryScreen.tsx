// SPDX-License-Identifier: MIT
import { Alert, StyleSheet, View } from 'react-native';

import { devicesOf, useDevices, useDeviceNames, useKindNames } from '@/src/devices';
import { HOMES_READ, mayOverseeDropIns, OneHome } from '@/src/homes';
import { useText } from '@/src/shared/catalog';
import { failureMessage, Refused } from '@/src/shared/cloud';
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
import type { App } from '@/src/shared/protocols';
import { Outdated, useOffline } from '@/src/shared/queries';

import { dropInsOf } from '../domain/keys';
import { useDeleteDropIn, useDeleteEndedDropIns, useDropIns } from '../services/records';

/**
 * A home's records of Drop Ins, apart from starting one, as Alexa keeps its Drop In history in
 * Recents, beside Drop In (Amazon's help, "Calling and Drop In History", read 2026-12-24): they
 * stay reachable when no device takes a Drop In now, its switch off or the device gone, since the
 * records protect the people at the devices (ADR-0012, decision 2).
 */
export function DropInHistoryScreen({ homeId }: { homeId: string }) {
  return <OneHome homeId={homeId}>{(home) => <History home={home} />}</OneHome>;
}

function History({ home }: { home: App.Home }) {
  const text = useText();
  return (
    <Screen scroll style={styles.page}>
      <Outdated
        reads={[HOMES_READ, { queryKey: devicesOf(home.id) }, { queryKey: dropInsOf(home.id) }]}
      />
      <Text ink="textMuted">{text('dropins.history.lead')}</Text>
      <Records home={home} />
    </Screen>
  );
}

/**
 * The home's records, the newest first, a page at a time: who dropped in on which device, and
 * when. The owner sees everyone's, and a member their own. The owner deletes one, confirmed first
 * in the phone's own dialog; no one else may, since the records protect the people at the device
 * (the app API 1.17, The records). The owner also deletes at once all those of the Drop Ins that
 * have ended (1.20), at the top of the records, as Alexa offers "Remove all Calling and Drop In
 * history" in the More menu of its Recents page (Amazon's help, "Calling and Drop In History") and
 * Android's Dialer "Clear call history" in its call history's menu (AOSP Dialer at 544da8b,
 * call_log_options.xml), both read 2026-12-25: the app has no menu on a page, so it is a button
 * there. It asks first, in the words of the Dialer's "Clear call history?" (ClearCallLogDialog),
 * and says that a Drop In under way goes on, as the app API asks.
 */
function Records({ home }: { home: App.Home }) {
  const text = useText();
  const records = useDropIns(home.id);
  const offline = useOffline();
  const remove = useDeleteDropIn(home.id);
  const removeAll = useDeleteEndedDropIns(home.id);
  const all = records.data?.pages.flatMap((page) => page.drop_ins) ?? [];
  // Whether there may be a record of a Drop In that has ended: in what the page shows, or in a
  // page that it has not read yet.
  const ended = records.hasNextPage || all.some((record) => record.end_time !== undefined);

  function confirmAll() {
    Alert.alert(
      text('dropins.records.delete_all.title'),
      text('dropins.records.delete_all.message'),
      [
        { text: text('dropins.records.delete_all.cancel'), style: 'cancel' },
        {
          text: text('dropins.records.delete_all.confirm'),
          style: 'destructive',
          onPress: () =>
            removeAll.mutate(undefined, {
              onSuccess: () => haptic('success'),
              onError: () => haptic('error'),
            }),
        },
      ],
    );
  }

  return (
    <View style={styles.section}>
      {!mayOverseeDropIns(home.role) && (
        <Text variant="caption" ink="textMuted">
          {text('dropins.records.own')}
        </Text>
      )}
      {mayOverseeDropIns(home.role) && records.isSuccess && ended && (
        <Button
          variant="danger"
          label={text('dropins.records.delete_all')}
          accessibilityLabel={text('dropins.records.delete_all.which')}
          onPress={confirmAll}
          busy={removeAll.isPending}
          // One deletion at a time, a record's or all of them: each reads the list again.
          disabled={offline || remove.isPending}
        />
      )}
      {removeAll.isError && (
        <Notice role="alert" ink="danger">
          {refusal(text, removeAll.error)}
        </Notice>
      )}
      {remove.isError && (
        <Notice role="alert" ink="danger">
          {text(failureMessage(remove.error))}
        </Notice>
      )}
      {records.isPending ? (
        <Skeleton width="70%" height={TYPE.body.lineHeight} radius={RADIUS.sm} />
      ) : records.isLoadingError ? (
        <View style={styles.section}>
          <Notice role="alert" ink="danger">
            {text(failureMessage(records.error))}
          </Notice>
          <Button
            variant="secondary"
            label={text('dropins.retry')}
            onPress={() => void records.refetch()}
            disabled={offline}
          />
        </View>
      ) : all.length === 0 ? (
        <Text ink="textMuted">{text('dropins.records.empty')}</Text>
      ) : (
        all.map((record) => (
          <Record
            key={record.id}
            home={home}
            record={record}
            deleting={remove.isPending && remove.variables === record.id}
            // One deletion at a time: the mutation tracks only its latest, and deleting them all
            // takes this one too.
            blocked={removeAll.isPending || (remove.isPending && remove.variables !== record.id)}
            onDelete={() =>
              remove.mutate(record.id, {
                onSuccess: () => haptic('success'),
                onError: () => haptic('error'),
              })
            }
          />
        ))
      )}
      {records.hasNextPage && (
        <Button
          variant="secondary"
          label={text('dropins.records.more')}
          onPress={() => void records.fetchNextPage()}
          busy={records.isFetchingNextPage}
          disabled={offline}
        />
      )}
    </View>
  );
}

/** One record: who dropped in on which device, with the device's name then, and when. */
function Record({
  home,
  record,
  deleting,
  blocked,
  onDelete,
}: {
  home: App.Home;
  record: App.DropIn;
  deleting: boolean;
  blocked: boolean;
  onDelete: () => void;
}) {
  const text = useText();
  const offline = useOffline();
  const nameOf = useDeviceNames();
  const kindName = useKindNames();
  const device = useDevices(home.id).data?.find((each) => each.id === record.device_id);
  const which = {
    person: record.display_name,
    device: record.device_name ?? (device === undefined ? kindName(undefined) : nameOf(device)),
    time: new Date(record.start_time),
  };

  function confirm() {
    Alert.alert(text('dropins.record.delete.title'), text('dropins.record.delete.message', which), [
      { text: text('dropins.record.delete.cancel'), style: 'cancel' },
      { text: text('dropins.record.delete.confirm'), style: 'destructive', onPress: onDelete },
    ]);
  }

  return (
    <View style={styles.item}>
      <Text>{text('dropins.record', which)}</Text>
      <Text variant="caption" ink="textMuted">
        {text(
          record.end_time === undefined ? 'dropins.record.under_way' : 'dropins.record.time',
          which,
        )}
      </Text>
      {mayOverseeDropIns(home.role) && (
        <Button
          variant="danger"
          label={text('dropins.record.delete')}
          accessibilityLabel={text('dropins.record.delete.which', which)}
          onPress={confirm}
          busy={deleting}
          disabled={offline || blocked}
        />
      )}
    </View>
  );
}

/** What the page says of `error`, which deleting all the records met: the owner's role, which
 *  another phone may have handed over meanwhile, or the cloud's failure. */
function refusal(text: ReturnType<typeof useText>, error: Error): string {
  if (error instanceof Refused && error.is('role_required'))
    return text('dropins.records.not_allowed');
  return text(failureMessage(error));
}

const styles = StyleSheet.create({
  page: { gap: SPACE.xl },
  section: { gap: SPACE.md },
  item: { gap: SPACE.xs, paddingVertical: SPACE.sm },
});
