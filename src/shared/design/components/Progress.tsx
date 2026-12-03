// SPDX-License-Identifier: MIT
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { type CSSTransitionProperties } from 'react-native-reanimated';

import { useMotion, useTheme } from '../DesignProvider';
import { PROGRESS, RADIUS } from '../layout';
import { CSS_CURVE, DURATION, TONE_BLEND, VIEW_BLEND } from '../motion';

export interface ProgressProps {
  /** How far it is, in whole percent from 0 to 100. */
  percent: number;
  /** What is under way, for screen readers, which they hear with how far it is. */
  label: string;
  /** Where it sits: its margins, its width. Its look is its own. */
  style?: StyleProp<ViewStyle>;
}

/**
 * How far something is whose end is known, as a bar that fills in the tone over a track of its
 * tint: Material's linear progress indicator, determinate, for "when progress and wait time is
 * known" (material-components-android, ProgressIndicator, read 2026-12-03). Waiting whose end is
 * unknown is a `Pulse`. The bar grows to each new value; with reduce motion on, it jumps.
 * Screen readers hear it as a progress bar, by its label, with its percent.
 */
export function Progress({ percent, label, style }: ProgressProps) {
  const { color } = useTheme();
  const { reduced } = useMotion();
  const shown = Math.min(100, Math.max(0, Math.round(percent)));
  return (
    <Animated.View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: shown }}
      style={[styles.track, { backgroundColor: color.accentSoft }, VIEW_BLEND, style]}
    >
      <Animated.View
        testID="progress-bar"
        style={[
          styles.bar,
          { width: `${shown}%`, backgroundColor: color.accent },
          reduced ? VIEW_BLEND : GROW,
        ]}
      />
    </Animated.View>
  );
}

// The bar grows to its new value as a small change does, and blends with the tone.
const GROW: CSSTransitionProperties<ViewStyle> = {
  transitionProperty: ['width', 'backgroundColor'],
  transitionDuration: [DURATION.change, TONE_BLEND.duration],
  transitionTimingFunction: [CSS_CURVE.out, TONE_BLEND.easing],
};

const styles = StyleSheet.create({
  track: { height: PROGRESS, borderRadius: RADIUS.full, overflow: 'hidden' },
  bar: { height: PROGRESS, borderRadius: RADIUS.full },
});
