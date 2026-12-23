// SPDX-License-Identifier: MIT
// Renders a screen as the app does: with a catalog, the design system and the phone's safe area.
import { onlineManager } from '@tanstack/react-query';
import { act, render } from '@testing-library/react-native';
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Catalog, CatalogProvider, CATALOGS } from '@/src/shared/catalog';
import { runtimeSettings } from '@/src/shared/config';
import { DesignProvider, useDesign, type Design } from '@/src/shared/design';

// A phone's screen, with bars at the top and the bottom.
const METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, left: 0, right: 0, bottom: 34 },
};

const seen: { design?: Design } = {};

// Hands the design's state, as the screen sees it, to the test.
function DesignProbe() {
  const design = useDesign();
  useEffect(() => {
    seen.design = design;
  });
  return null;
}

// The providers wrap the screen, so that a test's `rerender` keeps them.
export function renderScreen(screen: ReactElement, languages: string[] = ['en']) {
  seen.design = undefined;
  // The tests' phone reads a time in UTC, as their host does (jest.config.js).
  const catalog = new Catalog(
    CATALOGS,
    languages,
    () => {},
    () => 'UTC',
  );
  function App({ children }: { children: ReactNode }) {
    return (
      <SafeAreaProvider initialMetrics={METRICS}>
        <CatalogProvider catalog={catalog}>
          <DesignProvider>
            {children}
            <DesignProbe />
          </DesignProvider>
        </CatalogProvider>
      </SafeAreaProvider>
    );
  }
  return render(screen, { wrapper: App });
}

/**
 * Takes the phone offline for as long as the strip that says so waits, on Jest's clock, so that a
 * screen under the app's `OfflineStrip` shows it; the clock is the machine's again after.
 */
export async function goOffline() {
  jest.useFakeTimers();
  try {
    await act(async () => onlineManager.setOnline(false));
    await act(async () => {
      jest.advanceTimersByTime(runtimeSettings().offline_notice.delay * 1000);
    });
  } finally {
    jest.useRealTimers();
  }
}

/** Brings the phone back online. */
export async function goOnline() {
  await act(async () => onlineManager.setOnline(true));
}

/** The design's state, with what changes it, as the screen rendered last saw it. */
export function design(): Design {
  if (seen.design === undefined) {
    throw new Error('nothing was rendered with renderScreen');
  }
  return seen.design;
}

/**
 * Runs `run` as the app runs, outside `act`. An update that no interaction caused, as Expo Router
 * opens a page, renders at default priority, and React runs its effects in a later task, once the
 * screen is painted (react.dev, useEffect, "Caveats"); within `act`, it runs them at once. React
 * does not warn of updates outside `act` meanwhile (`IS_REACT_ACT_ENVIRONMENT`).
 */
export async function outsideAct(run: () => Promise<void>) {
  const was = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  try {
    await run();
  } finally {
    globalThis.IS_REACT_ACT_ENVIRONMENT = was;
  }
}

/** Runs `run` as React commits the page beside it, before that page's effects run. */
export function OnCommit({ run }: { run: () => void }) {
  useLayoutEffect(() => run(), [run]);
  return null;
}

/** Opens a page in `Later`, or gives the page open other props, as a route's parameters. */
export interface Opening {
  open: (page: ReactNode) => void;
}

/** `under`, as a page under another, and over it the page that `open` gives. */
export function Later({ under, ref }: { under: ReactNode; ref: Ref<Opening> }) {
  const [page, open] = useState<ReactNode>();
  useImperativeHandle(ref, () => ({ open }), []);
  return (
    <>
      {under}
      {page}
    </>
  );
}
