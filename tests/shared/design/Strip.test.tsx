// SPDX-License-Identifier: MIT
// The strip at the top of every page, which the app's root fills (ADR-0009): each change is heard
// once, VoiceOver by one announcement for the whole app, TalkBack and the web by each page's live
// region, on the screen before its text; a page that opens with the strip already there is silent.
import { screen } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';

import { Screen, StripProvider, Text } from '@/src/shared/design';

import { renderScreen } from '../../render';

const announce = AccessibilityInfo.announceForAccessibilityWithOptions as jest.Mock;

beforeEach(() => jest.clearAllMocks());

afterEach(() => jest.restoreAllMocks());

/** `pages` pages, each drawn by `Screen`, under a strip that says `text`. */
function Pages({ text, pages = 1 }: { text?: string; pages?: number }) {
  return (
    <StripProvider text={text}>
      {Array.from({ length: pages }, (_, page) => (
        <Screen key={page} testID={`page ${page}`}>
          <Text>{`Page ${page}`}</Text>
        </Screen>
      ))}
    </StripProvider>
  );
}

async function show(text?: string, pages?: number) {
  const view = await renderScreen(<Pages text={text} pages={pages} />);
  return (next?: string, more?: number) => view.rerender(<Pages text={next} pages={more} />);
}

/** The views of the screen that are live regions, as the platform's screen reader sees them. */
function liveRegions() {
  return screen.container.queryAll(
    (view) =>
      view.props.accessibilityLiveRegion !== undefined || view.props['aria-live'] !== undefined,
  );
}

describe('on iOS', () => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', 'ios'));

  test('each change is announced once, as a status, whatever the pages that show it', async () => {
    const change = await show(undefined, 2);
    expect(announce).not.toHaveBeenCalled();
    await change('No internet connection.', 2);
    expect(screen.getAllByText('No internet connection.')).toHaveLength(2);
    expect(announce.mock.calls).toEqual([['No internet connection.', { queue: true }]]);
    // A page that opens with the strip there, or a render, says nothing more.
    await change('No internet connection.', 3);
    expect(screen.getAllByText('No internet connection.')).toHaveLength(3);
    expect(announce).toHaveBeenCalledTimes(1);
    await change('Back online.', 3);
    expect(announce.mock.calls.at(-1)).toEqual(['Back online.', { queue: true }]);
    // The strip leaving is silent.
    await change(undefined, 3);
    expect(screen.queryByText('Back online.')).toBeNull();
    expect(announce).toHaveBeenCalledTimes(2);
    expect(liveRegions()).toEqual([]);
  });

  test('a strip that is there as the app starts is announced', async () => {
    await show('No internet connection.');
    expect(announce.mock.calls).toEqual([['No internet connection.', { queue: true }]]);
  });
});

describe('on Android', () => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', 'android'));

  test('each page’s strip is a polite live region, kept apart, on the screen before its text', async () => {
    const change = await show(undefined, 2);
    const regions = liveRegions();
    expect(regions).toHaveLength(2);
    for (const region of regions) {
      expect(region.props).toMatchObject({ accessibilityLiveRegion: 'polite', collapsable: false });
      expect(region.props).not.toHaveProperty('aria-live');
      expect(region.children).toEqual([]);
    }
    await change('No internet connection.', 2);
    for (const region of liveRegions()) {
      expect(region).toHaveTextContent('No internet connection.');
    }
    expect(announce).not.toHaveBeenCalled();
    expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
  });

  test('the strip is the first thing on a page, above what the page draws', async () => {
    await show('No internet connection.');
    const page = screen.getByTestId('page 0');
    expect(page.children[0]).toHaveProp('accessibilityLiveRegion', 'polite');
    expect(page.children[0]).toHaveTextContent('No internet connection.');
    expect(page.children[1]).toHaveTextContent('Page 0');
  });
});

describe('on the web', () => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', 'web'));

  test('each page’s strip is a polite live region, on the page before its text', async () => {
    const change = await show();
    const [region] = liveRegions();
    expect(region.props).toMatchObject({ 'aria-live': 'polite' });
    expect(region.props).not.toHaveProperty('accessibilityLiveRegion');
    expect(region.children).toEqual([]);
    await change('No internet connection.');
    expect(liveRegions()[0]).toHaveTextContent('No internet connection.');
    expect(announce).not.toHaveBeenCalled();
  });
});
