// SPDX-License-Identifier: MIT
// A session's label: the phone's model, as the cloud takes it (the app API, The exchange; Names):
// none when it breaks the rules of a name, which the cloud refuses with invalid_request.
import { sessionLabel } from '@/src/account/domain/label';

test.each([
  ['Pixel 8', 'Pixel 8'],
  ['  iPhone 16 Pro  ', 'iPhone 16 Pro'],
  ['Galaxy\u0000 S25', undefined],
  ['Galaxy S25\u0085', undefined],
  ['\u200b', undefined],
  ['Pixel 8\ufe0f\ufe0f', undefined],
  ['Pixel\u{e0041}', undefined],
  [
    'Pixel \u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}',
    'Pixel \u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}',
  ],
  ['', undefined],
  ['\u0007', undefined],
  [null, undefined],
  [undefined, undefined],
])('the model %j is labelled %j', (model, label) => {
  expect(sessionLabel(model)).toBe(label);
});

test('a label is cut to 100 characters, counted as the schema counts them', () => {
  const label = sessionLabel('😀'.repeat(150))!;
  expect([...label]).toHaveLength(100);
  expect(label.endsWith('😀')).toBe(true);
});
