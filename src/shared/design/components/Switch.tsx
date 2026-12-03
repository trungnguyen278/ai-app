// SPDX-License-Identifier: MIT
import {
  Platform,
  Switch as NativeSwitch,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { useTheme } from '../DesignProvider';
import { RADIUS, SPACE, TARGET } from '../layout';
import { DISABLED_OPACITY } from '../palette';
import { Press } from './Press';
import { Pulse } from './Pulse';
import { Text } from './Text';

export interface SwitchProps {
  /** What the switch turns on or off: screen readers say it. */
  label: string;
  /** What it does, on a line under the label. */
  detail?: string;
  /** Whether it is on. */
  value: boolean;
  /** Called with the other value when it is pressed. */
  onChange: (value: boolean) => void;
  /** It cannot be changed now. */
  disabled?: boolean;
  /** The change is being made, such as by the cloud: the tone pulses beside the label, and the
   *  switch cannot be pressed again until it is done. */
  busy?: boolean;
  /** Where it sits: its margins, its width. Its look is its own. */
  style?: StyleProp<ViewStyle>;
  /** How tests, and end-to-end tests, find it. */
  testID?: string;
}

/**
 * A setting that is on or off, in a row on a surface, with its label and a line on what it
 * does, and the platform's own switch at its end: Material's on Android, its track in the tone
 * and its thumb in the ink on it when on, its thumb in the outline on the fill when off
 * (material-components-android, Switch, read 2026-12-03); Apple's on iOS, in the tone when on.
 * The whole row is one control, which screen readers hear as a switch, on or off, by its label.
 */
export function Switch({
  label,
  detail,
  value,
  onChange,
  disabled = false,
  busy = false,
  style,
  testID,
}: SwitchProps) {
  const { color } = useTheme();
  const inactive = disabled || busy;
  return (
    <Press
      testID={testID}
      feedback="light"
      haptic="select"
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityHint={detail}
      accessibilityState={{ checked: value, disabled: inactive, busy }}
      disabled={inactive}
      onPress={() => onChange(!value)}
      style={[styles.row, { backgroundColor: color.surface }, disabled && styles.disabled, style]}
    >
      <View style={styles.grow}>
        <Text>{label}</Text>
        {detail !== undefined && (
          <Text variant="caption" ink="textMuted">
            {detail}
          </Text>
        )}
      </View>
      {busy && (
        // The row tells screen readers that it is busy: the dots are for the eyes.
        <View aria-hidden>
          <Pulse />
        </View>
      )}
      {/* The row takes the press, and screen readers hear the row: the switch only shows. */}
      <View aria-hidden pointerEvents="none">
        <NativeSwitch
          testID="switch-native"
          value={value}
          disabled={inactive}
          trackColor={{ false: color.fill, true: color.accent }}
          ios_backgroundColor={color.fill}
          thumbColor={
            Platform.OS === 'android' ? (value ? color.onAccent : color.outline) : undefined
          }
        />
      </View>
    </Press>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACE.md,
    paddingHorizontal: SPACE.lg,
    paddingVertical: SPACE.md,
    borderRadius: RADIUS.lg,
    borderCurve: 'continuous',
  },
  grow: { flex: 1 },
  disabled: { opacity: DISABLED_OPACITY },
});
