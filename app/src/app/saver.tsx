/** Links the person's Saver to their personal book: give Saver an address, bring back its secret. */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, Share, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Brut, BrutBox, Display, Icon, StatusShade, Txt } from '@/components/ui';
import { useAccount } from '@/lib/account';
import { linkSaver, unlinkSaver, watchSaver } from '@/lib/cloud';
import { addedLabel } from '@/lib/data';
import { readSecret, type SaverLink, saverAddress } from '@/lib/saver';
import { C, F } from '@/lib/theme';

export default function SaverScreen() {
  const insets = useSafeAreaInsets();
  const uid = useAccount((s) => s.account?.uid);
  /** undefined: not known yet; null: not linked. */
  const [link, setLink] = useState<SaverLink | null | undefined>(undefined);
  const [pasted, setPasted] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => (uid ? watchSaver(uid, setLink) : undefined), [uid]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await action();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const connect = () => {
    const secret = readSecret(pasted);
    if (!uid) return;
    if (!secret) {
      setProblem('Ce n’est pas un secret de Saver : il commence par « whsec_ ».');
      return;
    }
    run(async () => {
      await linkSaver(uid, secret);
      setPasted('');
    });
  };

  const disconnect = () => {
    if (!uid) return;
    Alert.alert('Déconnecter Saver ?', 'Les recettes déjà reçues restent dans ton livre. Pense à supprimer aussi le webhook dans Saver.', [
      { text: 'Annuler', style: 'cancel' },
      { text: 'Déconnecter', style: 'destructive', onPress: () => run(() => unlinkSaver(uid)) },
    ]);
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.paper }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ paddingTop: insets.top + 8, paddingBottom: insets.bottom + 40, paddingHorizontal: 16 }}>
        <View style={styles.bar}>
          <Brut radius={12} style={styles.sq} onPress={() => router.back()} accessibilityLabel="Retour">
            <Icon name="arrow-back" />
          </Brut>
        </View>
        <Display size={34} style={{ marginTop: 12 }}>Saver</Display>
        <Txt size={15} style={styles.text}>
          Chaque recette que tu enregistres dans Saver arrive dans ton livre perso, dans le dossier « Vu en ligne ».
        </Txt>

        {!uid ? (
          <Txt size={15} font="semi" color={C.muted} style={{ marginTop: 20 }}>Connecte-toi d’abord avec Google.</Txt>
        ) : link === undefined ? (
          <ActivityIndicator color={C.ink} style={{ marginTop: 40 }} />
        ) : link ? (
          <BrutBox radius={18} style={styles.card}>
            <View style={styles.row}>
              <Icon name={link.lastMessageAt ? 'check-circle' : 'hourglass-empty'} color={link.lastMessageAt ? C.teal : C.amber} />
              <Display size={20}>{link.lastMessageAt ? 'Saver est connecté' : 'En attente de Saver'}</Display>
            </View>
            <Txt size={14} style={styles.text}>
              {link.lastMessageAt
                ? `Dernier message reçu : ${addedLabel(link.lastMessageAt).toLowerCase()}.`
                : 'Dans Saver, envoie un message de test depuis la page du webhook : il s’affichera ici.'}
            </Txt>
            <Brut radius={14} style={styles.button} onPress={disconnect} disabled={busy}>
              <Txt font="bold">Déconnecter</Txt>
            </Brut>
          </BrutBox>
        ) : (
          <>
            <BrutBox radius={18} style={styles.card}>
              <Display size={20}>1. Donne cette adresse à Saver</Display>
              <Txt size={14} style={styles.text}>
                Sur Saver, dans ton compte, page Webhooks : ajoute un webhook avec cette adresse, pour les recettes seulement, quand un lien est ajouté ou modifié.
              </Txt>
              <Txt selectable size={13} font="medium" style={styles.address}>{saverAddress(uid)}</Txt>
              <Brut color={C.amber} radius={14} style={styles.button} onPress={() => Share.share({ message: saverAddress(uid) }).catch(() => undefined)}>
                <Icon name="share" size={20} />
                <Txt font="bold">Copier ou envoyer l’adresse</Txt>
              </Brut>
            </BrutBox>
            <BrutBox radius={18} style={styles.card}>
              <Display size={20}>2. Colle le secret du webhook</Display>
              <Txt size={14} style={styles.text}>Saver l’affiche une fois le webhook créé. Il prouve que les messages viennent bien de lui.</Txt>
              <TextInput
                value={pasted}
                onChangeText={(t) => { setPasted(t); setProblem(null); }}
                placeholder="whsec_…"
                placeholderTextColor={C.muted}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                returnKeyType="done"
                onSubmitEditing={connect}
                style={styles.input}
                accessibilityLabel="Secret du webhook"
              />
              <Brut color={C.ink} shadow={C.pink} radius={14} style={styles.button} onPress={connect} disabled={busy || !pasted.trim()}>
                {busy ? <ActivityIndicator color={C.paper} /> : <Txt font="bold" color={C.paper}>Connecter Saver</Txt>}
              </Brut>
            </BrutBox>
          </>
        )}
        {problem ? <Txt size={14} font="semi" color={C.coral} style={{ marginTop: 16 }}>{problem}</Txt> : null}
      </ScrollView>
      <StatusShade height={insets.top} />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { height: 56, flexDirection: 'row', alignItems: 'center' },
  sq: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  text: { marginTop: 8, lineHeight: 21 },
  card: { marginTop: 20, padding: 16 },
  address: { marginTop: 12, padding: 10, borderWidth: 2, borderColor: C.ink, borderRadius: 10, backgroundColor: C.paper },
  button: { marginTop: 14, height: 48, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  input: { marginTop: 12, height: 48, paddingHorizontal: 12, borderWidth: 2, borderColor: C.ink, borderRadius: 10, backgroundColor: C.paper, color: C.ink, fontFamily: F.medium, fontSize: 15 },
});
