// SPDX-License-Identifier: MIT
import { StyleSheet, View } from 'react-native';

import { useLanguageName, useText } from '@/src/shared/catalog';
import { Button, haptic, Notice, Screen, SPACE, Text } from '@/src/shared/design';
import type { App } from '@/src/shared/protocols';
import { Outdated, useOffline } from '@/src/shared/queries';

import { ACCOUNT } from '../domain/keys';
import { addable, movedUp } from '../domain/languages';
import { changeFailure, useChangeAccount } from '../services/account';
import { ReadAccount } from './ReadAccount';

/**
 * The person's languages, most preferred first: what the cloud writes to them in. They change
 * neither the app's language nor a robot's, and the page says so first, as Google's account says
 * that a phone's apps follow the phone ("Change your language", support.google.com/accounts/
 * answer/32047, read 2027-01-01).
 */
export function LanguagesScreen() {
  const text = useText();
  return (
    <Screen scroll style={styles.page}>
      <Outdated reads={[{ queryKey: ACCOUNT }]} />
      <Text ink="textMuted">{text('account.languages.lead')}</Text>
      <ReadAccount>{(account) => <Languages account={account} />}</ReadAccount>
    </Screen>
  );
}

/**
 * The list, each language with its moves beside it, and those to add under it, as Chrome's
 * settings have it ("Change Chrome languages", support.google.com/chrome/answer/173424, read
 * 2027-01-01): buttons, which every reader can press, where a drag takes a hand and an eye. One
 * move is enough for any order. Each press is sent at once, and shows while it is asked
 * (TanStack Query's optimistic updates, by the mutation's variables); then the list is the
 * cloud's again.
 */
function Languages({ account }: { account: App.Account }) {
  const text = useText();
  const languageName = useLanguageName();
  const offline = useOffline();
  const { change, changing } = useChangeAccount();
  const asked = change.isPending ? change.variables.changes.languages : undefined;
  const chosen = asked ?? account.languages;
  const more = addable(chosen);
  const held = offline || changing;

  function choose(languages: string[]) {
    change.mutate(
      { account, changes: { languages } },
      { onSuccess: () => haptic('success'), onError: () => haptic('error') },
    );
  }

  return (
    <>
      {change.isSuccess && (
        <Notice key={change.submittedAt} role="status" ink="textMuted">
          {text('account.languages.saved')}
        </Notice>
      )}
      {change.isError && (
        <Notice key={change.submittedAt} role="alert" ink="danger">
          {text(changeFailure(change.error))}
        </Notice>
      )}
      <View style={styles.part}>
        {chosen.length === 0 && <Text>{text('account.languages.none')}</Text>}
        {chosen.map((tag, index) => {
          const language = languageName(tag);
          return (
            <View key={tag} style={styles.item}>
              <Text style={styles.name}>{language}</Text>
              <View style={styles.actions}>
                {index > 0 && (
                  <Button
                    variant="plain"
                    label={text('account.languages.up')}
                    accessibilityLabel={text('account.languages.up.which', { language })}
                    onPress={() => choose(movedUp(chosen, index))}
                    disabled={held}
                  />
                )}
                <Button
                  variant="plain"
                  label={text('account.languages.remove')}
                  accessibilityLabel={text('account.languages.remove.which', { language })}
                  onPress={() => choose(chosen.filter((each) => each !== tag))}
                  disabled={held}
                />
              </View>
            </View>
          );
        })}
      </View>
      {more.length > 0 && (
        <View style={styles.part}>
          <Text variant="heading">{text('account.languages.add')}</Text>
          {more.map((tag) => {
            const language = languageName(tag);
            return (
              <Button
                key={tag}
                variant="secondary"
                label={language}
                accessibilityLabel={text('account.languages.add.which', { language })}
                onPress={() => choose([...chosen, tag])}
                disabled={held}
              />
            );
          })}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  page: { gap: SPACE.xl },
  part: { gap: SPACE.md },
  // With large type, the buttons go under the name, then under each other.
  item: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  name: { flexGrow: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap' },
});
