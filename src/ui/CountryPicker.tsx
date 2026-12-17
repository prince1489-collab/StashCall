import { useState } from 'react';
import { Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

import { COMMON_PASSPORTS, countryName, passportName, searchCountries } from '../domain/countries';
import { styles } from './Form';
import { colors, space } from './theme';

/**
 * A searchable list of countries in a sheet. For passports it names them
 * "Indian passport" and puts the common ones first.
 */
export function CountryPicker(props: {
  visible: boolean;
  title: string;
  value?: string;
  passports?: boolean;
  onPick: (code: string) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const found = searchCountries(query);
  const list = props.passports && !query.trim() ? [...COMMON_PASSPORTS, ...found.filter((c) => !COMMON_PASSPORTS.includes(c))] : found;
  const close = () => {
    setQuery('');
    props.onClose();
  };
  return (
    <Modal visible={props.visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <View style={styles.modalHeader}>
        <Text style={styles.modalTitle}>{props.title}</Text>
        <Pressable onPress={close} accessibilityRole="button">
          <Text style={styles.link}>Cancel</Text>
        </Pressable>
      </View>
      <TextInput
        value={query}
        onChangeText={setQuery}
        placeholder="Search countries"
        placeholderTextColor={colors.muted}
        autoCorrect={false}
        style={{ margin: space.l, padding: space.m, borderRadius: 10, backgroundColor: colors.accentSoft, fontSize: 16, color: colors.text }}
        accessibilityLabel="Search countries"
      />
      <ScrollView keyboardShouldPersistTaps="handled">
        {list.map((code) => {
          const on = code === props.value;
          return (
            <Pressable
              key={code}
              style={styles.zoneItem}
              onPress={() => {
                props.onPick(code);
                close();
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
            >
              <Text style={[styles.label, on && { color: colors.accent, fontWeight: '600' }]}>
                {props.passports ? passportName(code) : countryName(code)}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </Modal>
  );
}
