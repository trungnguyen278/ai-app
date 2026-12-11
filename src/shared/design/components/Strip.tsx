// SPDX-License-Identifier: MIT
import { createContext, useContext, useEffect, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { announce } from '../announce';
import { useTheme } from '../DesignProvider';
import { GUTTER, SPACE } from '../layout';
import { Appear } from './Appear';
import { Text } from './Text';

// What the strip says on every page, or nothing.
const StripContext = createContext<string | undefined>(undefined);

export interface StripProviderProps {
  /** What the strip says, as the catalog wrote it; nothing while it does not show. */
  text: string | undefined;
  children: ReactNode;
}

/**
 * Gives every page beneath it what its strip says: news of the whole app, such as that the phone
 * is offline (ADR-0009). Screen readers hear each change once, a status, from here rather than
 * from each page, so that a page opened while the strip shows does not say it again:
 * - iOS announces the text as it changes, as a `Notice` is announced.
 * - Android, and the web, speak each page's strip, a live region (`Strip`).
 */
export function StripProvider({ text, children }: StripProviderProps) {
  useEffect(() => {
    if (Platform.OS === 'ios' && text !== undefined) announce(text, 'status');
  }, [text]);
  return <StripContext value={text}>{children}</StripContext>;
}

/**
 * The strip at the top of a page, which `Screen` draws: one line of news of the whole app, on a
 * surface across the page, that pushes the page down rather than covering it (Material's
 * banners). It arrives and leaves as `Appear` does. Nothing while there is no news.
 *
 * On Android, and the web, it is a polite live region, always on the page and empty without
 * news, so that its news is said as it comes or changes, as a `Notice`'s is; a page that
 * arrives with the strip already showing says nothing, as a region that arrives with its text
 * is not spoken (`View`'s `notifySubtreeAccessibilityStateChangedIfNeeded`, which does nothing
 * for a view not yet attached).
 */
export function Strip() {
  const { color } = useTheme();
  const text = useContext(StripContext);
  // React Native drops a view that only lays out, which a live region alone does not prevent
  // (`ViewShadowNode`, `formsView`, in React Native 0.88): the region must stay a view.
  const live =
    Platform.OS === 'android'
      ? { accessibilityLiveRegion: 'polite' as const }
      : Platform.OS === 'web'
        ? { 'aria-live': 'polite' as const }
        : {};
  return (
    <View collapsable={false} {...live}>
      {text !== undefined && (
        <Appear
          style={[
            styles.strip,
            { backgroundColor: color.surface, borderBottomColor: color.hairline },
          ]}
        >
          <Text ink="textMuted">{text}</Text>
        </Appear>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    paddingHorizontal: GUTTER,
    paddingVertical: SPACE.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
