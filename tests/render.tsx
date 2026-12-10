// SPDX-License-Identifier: MIT
// Renders a screen as the app does: with a catalog, the design system and the phone's safe area.
import { render } from '@testing-library/react-native';
import {
  useEffect,
  useImperativeHandle,
  useState,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Catalog, CatalogProvider, CATALOGS } from '@/src/shared/catalog';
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
  const catalog = new Catalog(CATALOGS, languages, () => {});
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

/** The design's state, with what changes it, as the screen rendered last saw it. */
export function design(): Design {
  if (seen.design === undefined) {
    throw new Error('nothing was rendered with renderScreen');
  }
  return seen.design;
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
