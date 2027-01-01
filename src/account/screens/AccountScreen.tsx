// SPDX-License-Identifier: MIT
import { Link, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { useLanguageName, useText } from '@/src/shared/catalog';
import { Button, haptic, Notice, Press, Screen, SPACE, Text, TextField } from '@/src/shared/design';
import { refusedForStrays, shown } from '@/src/shared/names';
import { accepts, type App } from '@/src/shared/protocols';
import { Outdated, useOffline } from '@/src/shared/queries';

import { usePerson, useSession } from '../AccountProvider';
import { ACCOUNT } from '../domain/keys';
import type { ProviderName } from '../ports/providers';
import { changeFailure, useChangeAccount } from '../services/account';
import { ReadAccount } from './ReadAccount';

// The providers that the app names. An account may have one that only another app signs in with.
const NAMED: readonly string[] = ['development', 'google', 'apple'] satisfies ProviderName[];

/**
 * The person signed in: their name, which they change as a name in a home is changed, their
 * email, and how they sign in; then their languages, where they are signed in, and signing out
 * here. Signing out, and where they are signed in, need nothing of the account's read.
 */
export function AccountScreen() {
  const text = useText();
  const languageName = useLanguageName();
  const { session } = useSession();
  const account = usePerson().data;
  const [leaving, setLeaving] = useState(false);
  return (
    <Screen scroll style={styles.page}>
      <Outdated reads={[{ queryKey: ACCOUNT }]} />
      <ReadAccount>{(read) => <Person account={read} />}</ReadAccount>
      <View style={styles.part}>
        {account !== undefined && (
          <Row
            href="/account/languages"
            title={text('account.languages')}
            detail={
              account.languages.length > 0
                ? languageName(account.languages[0])
                : text('account.languages.none')
            }
          />
        )}
        <Row href="/account/sessions" title={text('account.sessions')} />
      </View>
      <Button
        variant="secondary"
        label={text('account.sign_out')}
        busy={leaving}
        onPress={() => {
          setLeaving(true);
          void session.signOut();
        }}
      />
    </Screen>
  );
}

/** Who the person is: their name, to change, their email, and the providers they sign in with. */
function Person({ account }: { account: App.Account }) {
  const text = useText();
  const offline = useOffline();
  const { change, changing } = useChangeAccount();
  const [typed, setTyped] = useState<string>();
  const [fault, setFault] = useState<string>();
  const name = typed ?? account.display_name;
  const changed = typed !== undefined && typed.trim() !== account.display_name;

  function save() {
    // The keyboard's key too, as the button: a change only asks the cloud, one at a time.
    if (offline || changing) return;
    const chosen = name.trim();
    if (!accepts('name', chosen)) {
      haptic('error');
      setFault(
        text(refusedForStrays(chosen) ? 'account.name.hidden_characters' : 'account.name.error'),
      );
      return;
    }
    setFault(undefined);
    change.mutate(
      { account, changes: { display_name: chosen } },
      {
        onSuccess: () => {
          haptic('success');
          setTyped(undefined);
        },
        onError: () => haptic('error'),
      },
    );
  }

  return (
    <>
      <View style={styles.part}>
        <TextField
          testID="account-name"
          label={text('account.name')}
          hint={text('account.name.hint')}
          kind="name"
          value={name}
          onChangeText={setTyped}
          error={fault}
          returnKeyType="done"
          onSubmitEditing={save}
          disabled={change.isPending}
        />
        {account.email !== undefined && <Text ink="textMuted">{shown(account.email)}</Text>}
      </View>
      {changed && (
        <Button
          label={text('account.name.save')}
          onPress={save}
          busy={change.isPending}
          disabled={offline || (changing && !change.isPending)}
        />
      )}
      {/* While there is a change to save: a failure may hide one made, which the read after shows. */}
      {changed && change.isError && (
        <Notice key={change.submittedAt} role="alert" ink="danger">
          {text(changeFailure(change.error))}
        </Notice>
      )}
      <View style={styles.part}>
        <Text variant="heading">{text('account.identities')}</Text>
        {account.identities.map((identity) => (
          <View key={identity.id}>
            <Text>
              {text(
                `account.provider.${NAMED.includes(identity.provider) ? identity.provider : 'other'}`,
              )}
            </Text>
            {identity.email !== undefined && (
              <Text variant="caption" ink="textMuted">
                {shown(identity.email)}
              </Text>
            )}
          </View>
        ))}
      </View>
    </>
  );
}

/** A way to another of the account's pages, with what is there now under its name. */
function Row({ href, title, detail }: { href: Href; title: string; detail?: string }) {
  const text = useText();
  return (
    <Link href={href} asChild>
      <Press
        feedback="light"
        accessibilityLabel={detail === undefined ? title : text('account.row', { title, detail })}
      >
        <View style={styles.row}>
          <Text>{title}</Text>
          {detail !== undefined && (
            <Text variant="caption" ink="textMuted">
              {detail}
            </Text>
          )}
        </View>
      </Press>
    </Link>
  );
}

const styles = StyleSheet.create({
  page: { gap: SPACE.xxl },
  part: { gap: SPACE.sm },
  row: { paddingVertical: SPACE.sm },
});
