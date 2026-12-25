// SPDX-License-Identifier: MIT
// A home's devices as screens read and change them, through the cloud's cache (ADR-0004,
// decision 5).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { useCloud } from '@/src/account';
import { everyPage, Refused, type Changes } from '@/src/shared/cloud';
import type { App } from '@/src/shared/protocols';

import { devicesOf } from '../domain/keys';

/** What a screen waits for in a home's devices, such as a device just set up to come online, or
 *  an update to end: the devices are read again every `interval` seconds while `waits` says so
 *  of them as last read, or, before they are, of none. */
export interface Watch {
  interval: number;
  waits: (devices: App.Device[] | undefined) => boolean;
}

/** The devices of a home, every page of them, in the cloud's order. */
export function useDevices(homeId: string, watch?: Watch) {
  const cloud = useCloud();
  return useQuery({
    queryKey: devicesOf(homeId),
    queryFn: () =>
      everyPage(
        (page) => cloud.devices(homeId, page),
        (page) => page.devices,
      ),
    refetchInterval: (query) =>
      watch?.waits(query.state.data) === true ? watch.interval * 1000 : false,
  });
}

/** A device of a home, once its devices are read. */
export function useDevice(homeId: string, deviceId: string): App.Device | undefined {
  return useDevices(homeId).data?.find((device) => device.id === deviceId);
}

/** A device that can be renamed: one with an ETag, which only a cloud of 1.4 leaves out, and
 *  that cloud renames nothing. */
export type Renamable = App.Device & { etag: string };

/** Whether `device` can be renamed. */
export function isRenamable(device: App.Device): device is Renamable {
  return device.etag !== undefined;
}

/** A new name for a device, as the screen last read it. */
export interface Rename {
  device: Renamable;
  name: string;
}

/**
 * `device` as the cloud answered, in place of the one that a list of the home's devices holds.
 * A list without it, read before it was added, is left to the read that follows: written, it
 * would pass for a read since, which says that the device is gone (`useReadSinceOpened`), and
 * TanStack Query writes nothing for an `undefined` (@tanstack/query-core 5.105.3,
 * `setQueryData`).
 */
function answered(device: App.Device) {
  return (devices: App.Device[] | undefined) =>
    devices?.some((each) => each.id === device.id) === true
      ? devices.map((each) => (each.id === device.id ? device : each))
      : undefined;
}

/**
 * Rename a device, as the screen last read it: a change made meanwhile, by someone else, is
 * refused (`etag_mismatch`). The device as renamed goes at once into a list that holds it, and the
 * devices are read again either way, since an answer lost may hide a change made.
 */
export function useRenameDevice(homeId: string) {
  const cloud = useCloud();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: ({ device, name }: Rename) =>
      cloud.updateDevice(homeId, device.id, { name }, device.etag),
    onSuccess: (renamed) => queries.setQueryData(devicesOf(homeId), answered(renamed)),
    onSettled: () => queries.invalidateQueries({ queryKey: devicesOf(homeId) }),
  });
}

/**
 * Remove a device from the home, which only unlinks it (PROV-4): the cloud forgets its key, and
 * the device offers set-up again. One removed meanwhile, by someone else, is gone, which is what
 * removing wants, though the cloud answers 404. The devices are read again either way.
 */
export function useRemoveDevice(homeId: string) {
  const cloud = useCloud();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: async (device: App.Device) => {
      try {
        await cloud.removeDevice(homeId, device.id);
      } catch (error) {
        if (!(error instanceof Refused && error.status === 404)) throw error;
      }
    },
    onSettled: () => queries.invalidateQueries({ queryKey: devicesOf(homeId) }),
  });
}

/** One of the requests that ask a device about its updates (the app API, Updating a device). */
export type UpdateRequest =
  | { action: 'install'; version: string }
  | { action: 'cancel'; version: string }
  | { action: 'configure'; changes: Changes<App.UpdateConfigureRequest> };

/**
 * Ask a device about its updates: the cloud relays the request, and answers with the device as
 * the device's answer leaves it, which goes into the cache at once. The devices are read again
 * either way: after a refusal, which the device made on what it now reports, or no answer, which
 * may hide one that came (the app API, Updating a device). Nothing is sent again by itself: the
 * requests take no Idempotency-Key.
 */
export function useUpdateRequest(homeId: string, deviceId: string) {
  const cloud = useCloud();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (request: UpdateRequest) => {
      switch (request.action) {
        case 'install':
          return cloud.installUpdate(homeId, deviceId, request.version);
        case 'cancel':
          return cloud.cancelUpdate(homeId, deviceId, request.version);
        case 'configure':
          return cloud.configureUpdates(homeId, deviceId, request.changes);
      }
    },
    onSuccess: (device) => queries.setQueryData(devicesOf(homeId), answered(device)),
    onSettled: () => queries.invalidateQueries({ queryKey: devicesOf(homeId) }),
  });
}

/**
 * Turn a device's Drop In on or off (the app API 1.17, Dropping in: Its setting). The cloud
 * relays it as an update request: the device as its answer leaves it goes into the cache at
 * once, and the devices are read again either way, as after an update request.
 */
export function useConfigureDropIn(homeId: string, deviceId: string) {
  const cloud = useCloud();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: (on: boolean) => cloud.configureDropIn(homeId, deviceId, on),
    onSuccess: (device) => queries.setQueryData(devicesOf(homeId), answered(device)),
    onSettled: () => queries.invalidateQueries({ queryKey: devicesOf(homeId) }),
  });
}

/**
 * Confirm a device that the cloud holds (the app API 1.21, Confirming a held device): the device
 * as the cloud answered, no longer held, goes into the cache at once, and the devices are read
 * again either way, since an answer lost may hide a confirmation made. Asked again, the cloud
 * answers the same: the request is idempotent, and is never sent again by itself.
 */
export function useConfirmDevice(homeId: string, deviceId: string) {
  const cloud = useCloud();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: () => cloud.confirmDevice(homeId, deviceId),
    onSuccess: (device) => queries.setQueryData(devicesOf(homeId), answered(device)),
    onSettled: () => queries.invalidateQueries({ queryKey: devicesOf(homeId) }),
  });
}

/**
 * Ask a device to open set-up (the app API 1.19, Opening set-up). The cloud relays it as an
 * update request: the device as its answer leaves it, set-up open, goes into the cache at once,
 * and the devices are read again either way, as after an update request.
 */
export function useOpenSetup(homeId: string, deviceId: string) {
  const cloud = useCloud();
  const queries = useQueryClient();
  return useMutation({
    mutationFn: () => cloud.openSetup(homeId, deviceId),
    onSuccess: (device) => queries.setQueryData(devicesOf(homeId), answered(device)),
    onSettled: () => queries.invalidateQueries({ queryKey: devicesOf(homeId) }),
  });
}
