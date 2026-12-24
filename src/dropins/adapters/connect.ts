// SPDX-License-Identifier: MIT
// The media that a Drop In goes through: the rooms of the cloud that the session talks to.
import { SimulatedCloud, type Transport } from '@/src/shared/cloud';

import type { Media } from '../ports/media';
import { phoneMedia } from './livekit';
import { SimulatedMedia } from './simulated';
import { NoMedia } from './unavailable';

/**
 * The simulated cloud's rooms, when `transport` is the simulated cloud, whose rooms LiveKit
 * cannot reach; otherwise the phone's LiveKit, or, in an app without it, none.
 */
export function mediaFor(transport: Transport): Media {
  if (transport instanceof SimulatedCloud) return new SimulatedMedia(transport);
  return phoneMedia() ?? new NoMedia();
}
