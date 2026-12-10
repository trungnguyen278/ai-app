// SPDX-License-Identifier: MIT
import type { ReactNode } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../DesignProvider';
import { GUTTER, SPACE } from '../layout';
import { useReflow } from './Appear';
import { Strip } from './Strip';

export interface ScreenProps {
  children: ReactNode;
  /** A page longer than the screen scrolls. */
  scroll?: boolean;
  style?: StyleProp<ViewStyle>;
  /** How tests, and end-to-end tests, find the page. */
  testID?: string;
}

/**
 * A screen's page: the canvas, and the content within the gutter, clear of the system's bars.
 * Above the content, below the header, the strip, while it has news of the whole app; the
 * content moves down to make room for it, and stays below it as it scrolls.
 */
export function Screen({ children, scroll = false, style, testID }: ScreenProps) {
  const { color } = useTheme();
  const insets = useSafeAreaInsets();
  const reflow = useReflow();
  // iOS keeps a scrolling page clear of the bars itself; Android draws behind them.
  const bottom = scroll && Platform.OS === 'ios' ? 0 : insets.bottom;
  const content = [styles.content, { paddingBottom: SPACE.xl + bottom }, style];
  return (
    <View testID={testID} style={[styles.page, { backgroundColor: color.canvas }]}>
      <Strip />
      <Animated.View layout={reflow} style={styles.page}>
        {scroll ? (
          <ScrollView contentContainerStyle={content} contentInsetAdjustmentBehavior="automatic">
            {children}
          </ScrollView>
        ) : (
          <View style={[styles.page, content]}>{children}</View>
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { paddingHorizontal: GUTTER, paddingTop: SPACE.xl, gap: SPACE.lg },
});
