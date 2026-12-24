// SPDX-License-Identifier: MIT
import { Alert, StyleSheet, View } from 'react-native';

import { devicesOf, useDevices, useDeviceNames, useKindNames } from '@/src/devices';
import { HOMES_READ, mayDeleteDropIn, mayManage, OneHome } from '@/src/homes';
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
import type { App } from '@/src/shared/protocols';
import { Outdated, useOffline } from '@/src/shared/queries';

import { dropInsOf } from '../domain/keys';
import { useDeleteDropIn, useDropIns } from '../services/records';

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
 * when. The owner and the admins see everyone's, and a member their own. The owner deletes one,
 * confirmed first in the phone's own dialog; no one else may, since the records protect the
 * people at the device (the app API 1.17, The records).
 */
function Records({ home }: { home: App.Home }) {
  const text = useText();
  const records = useDropIns(home.id);
  const offline = useOffline();
  const remove = useDeleteDropIn(home.id);
  const all = records.data?.pages.flatMap((page) => page.drop_ins) ?? [];
  return (
    <View style={styles.section}>
      {!mayManage(home.role) && (
        <Text variant="caption" ink="textMuted">
          {text('dropins.records.own')}
        </Text>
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
            // One deletion at a time: the mutation tracks only its latest.
            blocked={remove.isPending && remove.variables !== record.id}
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
      {mayDeleteDropIn(home.role) && (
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

const styles = StyleSheet.create({
  page: { gap: SPACE.xl },
  section: { gap: SPACE.md },
  item: { gap: SPACE.xs, paddingVertical: SPACE.sm },
});
