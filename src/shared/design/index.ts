// SPDX-License-Identifier: MIT
// The design system (ADR-0003, docs/design.md): what other modules may import of it.
export {
  COMPONENT_CONTRAST,
  contrast,
  isHex,
  leastContrast,
  TEXT_CONTRAST,
  withOpacity,
} from './color';
export { Appear, enterFrames, exitFrames } from './components/Appear';
export type { AppearProps, Frames } from './components/Appear';
export { Button } from './components/Button';
export type { ButtonProps, ButtonVariant } from './components/Button';
export { ChoiceList } from './components/ChoiceList';
export type { ChoiceListProps, ChoiceOption } from './components/ChoiceList';
export { Glow } from './components/Glow';
export type { GlowProps } from './components/Glow';
export { Notice } from './components/Notice';
export type { NoticeProps } from './components/Notice';
export type { NoticeRole } from './announce';
export { Press } from './components/Press';
export type { PressProps } from './components/Press';
export { Progress } from './components/Progress';
export type { ProgressProps } from './components/Progress';
export { Pulse } from './components/Pulse';
export type { PulseProps } from './components/Pulse';
export { QrCode } from './components/QrCode';
export type { QrCodeProps } from './components/QrCode';
export { Screen } from './components/Screen';
export type { ScreenProps } from './components/Screen';
export { Skeleton } from './components/Skeleton';
export type { SkeletonProps } from './components/Skeleton';
export { Strip, StripProvider } from './components/Strip';
export type { StripProviderProps } from './components/Strip';
export { Switch } from './components/Switch';
export type { SwitchProps } from './components/Switch';
export { Text } from './components/Text';
export type { Ink, TextProps } from './components/Text';
export { TextField } from './components/TextField';
export type { FieldInput, FieldKind, TextFieldProps } from './components/TextField';
export { DesignProvider, useDesign, useMotion, useTheme } from './DesignProvider';
export type { Appearance, Design, MotionPreference } from './DesignProvider';
export { haptic, HAPTICS } from './haptics';
export type { HapticRole } from './haptics';
export {
  AVATAR,
  CODE_SIZE,
  GLOW_RADIUS,
  GUTTER,
  HERO,
  MARK,
  PROGRESS,
  RADIUS,
  RING_WIDTH,
  SPACE,
  TARGET,
} from './layout';
export {
  BREATH,
  CSS_CURVE,
  CSS_SPRING,
  CURVES,
  DURATION,
  EASE,
  ENTER,
  PRESS,
  SPRING_CURVE,
  STAGGER,
  TEXT_BLEND,
  TONE_BLEND,
  VIEW_BLEND,
  WAIT,
} from './motion';
export { DISABLED_OPACITY, PALETTE, SCHEMES } from './palette';
export type { Neutrals, Scheme } from './palette';
export { buildTheme, dangerColors, navigationTheme } from './theme';
export type { Colors, DangerColors, Theme } from './theme';
export { deriveTone } from './tone';
export type { ToneColors } from './tone';
export { FONT_FILES, FONTS, MARK_EXTENT, TYPE } from './typography';
export type { TypeVariant } from './typography';
