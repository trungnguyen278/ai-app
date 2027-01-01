// SPDX-License-Identifier: MIT
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { usePlainText, useText } from '@/src/shared/catalog';
import { failureMessage } from '@/src/shared/cloud';
import { Button, haptic, Notice, Screen, SPACE, Text } from '@/src/shared/design';
import { useOffline } from '@/src/shared/queries';

import { usePerson, useSession } from '../AccountProvider';
import { developmentProvider } from '../adapters/development';
import { SESSIONS } from '../domain/keys';

/**
 * Signs the test person in on other phones, which the development app alone has no other way to
 * have, so that signing them out can be walked through. In the studio, which the development app
 * alone has (ADR-0003). A test person is known by their email, so one without cannot be signed in
 * again once renamed.
 */
export function SimulatedPhonesScreen() {
  const text = useText();
  const { state } = useSession();
  return (
    <Screen scroll style={styles.page}>
      <Text ink="textMuted">{text('account.simulated.lead')}</Text>
      {state.status === 'signedIn' && <AnotherPhone />}
    </Screen>
  );
}

function AnotherPhone() {
  const text = useText();
  // What becomes a session's label carries no invisible marks.
  const plain = usePlainText();
  const offline = useOffline();
  const queries = useQueryClient();
  const { signIn } = useSession();
  const person = usePerson().data;
  const [number, setNumber] = useState(1);
  const add = useMutation({
    mutationFn: async ({ name, email, phone }: { name: string; email: string; phone: string }) => {
      const { nonce } = await signIn.nonce();
      const provider = developmentProvider(signIn, { displayName: name, email });
      const signedIn = await provider.signIn(nonce);
      // The other phone keeps its tokens: this one needs only that it is signed in.
      if (signedIn !== null) await signIn.exchange(signedIn.idToken, { sessionLabel: phone });
    },
    onSuccess: () => queries.invalidateQueries({ queryKey: SESSIONS }),
  });
  const email = person?.email;
  return (
    <>
      <Button
        label={text('account.simulated.add')}
        busy={add.isPending}
        disabled={offline || email === undefined}
        onPress={() => {
          if (person === undefined || email === undefined) return;
          add.mutate(
            {
              name: person.display_name,
              email,
              phone: plain('account.simulated.phone', { number }),
            },
            {
              onSuccess: () => {
                haptic('success');
                setNumber(number + 1);
              },
              onError: () => haptic('error'),
            },
          );
        }}
      />
      {add.isSuccess && (
        <Notice key={add.submittedAt} role="status">
          {text('account.simulated.added', { device: add.variables.phone })}
        </Notice>
      )}
      {add.isError && (
        <Notice key={add.submittedAt} role="alert" ink="danger">
          {text(failureMessage(add.error))}
        </Notice>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  page: { gap: SPACE.xl },
});
