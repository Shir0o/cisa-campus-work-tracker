// One-time "What's new" sheet after an update (notes: src/lib/releaseNotes.ts).
// A fresh install shows nothing and just records the current version.
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Constants from 'expo-constants';
import { Sheet } from '../ui/Sheet';
import { useV2Theme, v2SheetChrome } from '../../theme/v2';
import { translate } from '../../lib/i18n';
import { RELEASE_NOTES } from '../../lib/releaseNotes';
import { getLastSeenVersion, notesToShow, setLastSeenVersion, type VersionedNote } from '../../lib/whatsNew';

export function WhatsNewSheet() {
  const { c, font, fs, radius } = useV2Theme();
  const current = Constants.expoConfig?.version ?? null;
  const [notes, setNotes] = useState<VersionedNote[]>([]);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!current) return;
    let alive = true;
    (async () => {
      const lastSeen = await getLastSeenVersion();
      if (lastSeen === null) {
        await setLastSeenVersion(current);
        return;
      }
      const toShow = notesToShow(current, lastSeen, RELEASE_NOTES);
      if (!alive) return;
      if (toShow.length === 0) {
        if (lastSeen !== current) await setLastSeenVersion(current);
        return;
      }
      setNotes(toShow);
      setVisible(true);
    })();
    return () => {
      alive = false;
    };
  }, [current]);

  const dismiss = () => {
    setVisible(false);
    if (current) void setLastSeenVersion(current);
  };

  if (notes.length === 0) return null;

  return (
    <Sheet visible={visible} onClose={dismiss} {...v2SheetChrome(c)}>
      <View style={{ padding: 18 }} accessibilityLabel={translate('mobile.whatsNew.heading')}>
        <Text
          accessibilityRole="header"
          style={{ fontFamily: font.extra, fontSize: fs(20), color: c.card.ink, marginBottom: 12 }}
        >
          {translate('mobile.whatsNew.heading')}
        </Text>
        {notes.map((note) => (
          <View key={note.version} style={{ marginBottom: 16 }}>
            <Text style={{ fontFamily: font.bold, fontSize: fs(16), color: c.card.ink, marginBottom: 6 }}>
              {translate(note.title)}
            </Text>
            {note.items.map((key) => (
              <View key={key} style={{ flexDirection: 'row', gap: 8, marginBottom: 6 }}>
                <Text style={{ fontFamily: font.medium, fontSize: fs(14), color: c.card.ink2 }}>{'•'}</Text>
                <Text style={{ flex: 1, fontFamily: font.medium, fontSize: fs(14), color: c.card.ink2 }}>
                  {translate(key)}
                </Text>
              </View>
            ))}
          </View>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={translate('mobile.whatsNew.got_it')}
          onPress={dismiss}
          style={({ pressed }) => ({
            minHeight: 44,
            justifyContent: 'center',
            alignItems: 'center',
            backgroundColor: c.card.inverse,
            paddingVertical: 10,
            paddingHorizontal: 22,
            borderRadius: radius.button,
            opacity: pressed ? 0.75 : 1,
          })}
        >
          <Text style={{ fontFamily: font.bold, color: c.card.onInverse, fontSize: fs(14) }}>
            {translate('mobile.whatsNew.got_it')}
          </Text>
        </Pressable>
      </View>
    </Sheet>
  );
}
