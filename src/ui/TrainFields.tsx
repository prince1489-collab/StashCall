import { useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TextInput, View } from 'react-native';

import { stationLabel } from '../domain/stations';
import { defaultTrain, looksLikeTrainTicket, parseTrainText, type TrainReading } from '../domain/trains';
import type { LocalDateTime, TrainLeg } from '../domain/types';
import { pickTicket } from '../storage/photos';
import { readTicket } from '../tickets/readTicket';
import { DateTimeRow, MinutesStepper, Row, SwitchRow } from './Form';
import { colors, space } from './theme';

/**
 * A stop reached by train: read the IRCTC ticket or booking SMS, or type
 * the train number, stations and times. Planned from the hotel like a
 * flight: leave for the station, be on the platform early, the train.
 */
export function TrainFields({
  train,
  startDay,
  onChange,
}: {
  train?: TrainLeg;
  /** A sensible departure to start from, as local time. */
  startDay: LocalDateTime;
  onChange: (train: TrainLeg | undefined) => void;
}) {
  const [sms, setSms] = useState('');
  const [reading, setReading] = useState(false);
  const set = (patch: Partial<TrainLeg>) => train && onChange({ ...train, ...patch });

  const apply = (r: TrainReading) => {
    const base = train ?? defaultTrain(startDay);
    const next: TrainLeg = { ...base, ...Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)) };
    onChange(next);
    const got = [r.number && 'train', r.departure && 'departure', r.from && r.to && 'stations', r.pnr && 'PNR'].filter(Boolean);
    if (got.length === 0) Alert.alert('Nothing found', "StashCall couldn't find a train number or times in that. Type them in below.");
  };

  const readShot = async () => {
    const uri = await pickTicket();
    if (!uri) return;
    setReading(true);
    try {
      const text = (await readTicket(uri)).text ?? '';
      if (!looksLikeTrainTicket(text)) {
        Alert.alert("That doesn't look like a train ticket", 'Pick the IRCTC e-ticket or the booking SMS screenshot.');
        return;
      }
      apply(parseTrainText(text));
    } finally {
      setReading(false);
    }
  };

  const readSms = () => {
    apply(parseTrainText(sms));
    setSms('');
  };

  return (
    <>
      <SwitchRow
        label="Going by train"
        hint="Indian Railways, from the IRCTC ticket"
        value={!!train}
        onChange={(on) => onChange(on ? defaultTrain(startDay) : undefined)}
      />
      {train ? (
        <>
          <View style={styles.readRow}>
            <Text style={styles.link} onPress={() => void readShot()} accessibilityRole="button">
              Read the IRCTC ticket
            </Text>
            {reading ? <ActivityIndicator color={colors.accent} /> : null}
          </View>
          <View style={styles.smsRow}>
            <TextInput
              value={sms}
              onChangeText={setSms}
              placeholder="Or paste the booking SMS"
              placeholderTextColor={colors.muted}
              multiline
              style={styles.sms}
              accessibilityLabel="Booking SMS"
            />
            {sms.trim() ? (
              <Text style={styles.link} onPress={readSms} accessibilityRole="button">
                Read it
              </Text>
            ) : null}
          </View>
          <Field label="Train number" value={train.number} placeholder="12951" keyboard="number-pad" max={5} onChange={(number) => set({ number })} />
          <Field label="Train name" value={train.name ?? ''} placeholder="Mumbai Rajdhani" onChange={(name) => set({ name: name || undefined })} />
          <Field
            label="From station"
            hint={stationLabel(train.from)}
            value={train.from ?? ''}
            placeholder="MMCT"
            caps
            max={5}
            onChange={(from) => set({ from: from.toUpperCase() || undefined })}
          />
          <Field
            label="To station"
            hint={stationLabel(train.to)}
            value={train.to ?? ''}
            placeholder="NDLS"
            caps
            max={5}
            onChange={(to) => set({ to: to.toUpperCase() || undefined })}
          />
          <DateTimeRow label="Departs" value={train.departure} onChange={(departure) => set({ departure })} />
          <DateTimeRow
            label="Arrives"
            hint={train.arrives ? undefined : 'Optional'}
            value={train.arrives ?? train.departure}
            onChange={(arrives) => set({ arrives })}
          />
          <Field label="PNR" value={train.pnr ?? ''} placeholder="10 digits" keyboard="number-pad" max={10} onChange={(pnr) => set({ pnr: pnr || undefined })} />
          <Field label="Coach and seat" value={train.seat ?? ''} placeholder="B2 34" caps onChange={(seat) => set({ seat: seat || undefined })} />
          <MinutesStepper label="Hotel to station" value={train.travelMinutes} onChange={(travelMinutes) => set({ travelMinutes })} min={15} />
          <MinutesStepper
            label="At the station early"
            hint="Before departure"
            value={train.bufferMinutes}
            onChange={(bufferMinutes) => set({ bufferMinutes })}
            min={15}
            max={120}
          />
        </>
      ) : null}
    </>
  );
}

function Field(props: {
  label: string;
  hint?: string;
  value: string;
  placeholder: string;
  keyboard?: 'number-pad';
  caps?: boolean;
  max?: number;
  onChange: (v: string) => void;
}) {
  return (
    <Row label={props.label} hint={props.hint}>
      <TextInput
        value={props.value}
        onChangeText={props.onChange}
        placeholder={props.placeholder}
        placeholderTextColor={colors.muted}
        keyboardType={props.keyboard}
        autoCapitalize={props.caps ? 'characters' : 'words'}
        autoCorrect={false}
        maxLength={props.max}
        style={styles.input}
        accessibilityLabel={props.label}
      />
    </Row>
  );
}

const styles = StyleSheet.create({
  readRow: { flexDirection: 'row', alignItems: 'center', gap: space.s, paddingHorizontal: space.l, paddingTop: space.m },
  smsRow: { paddingHorizontal: space.l, paddingBottom: space.s, gap: space.xs },
  sms: { fontSize: 14, color: colors.text, minHeight: 40, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border },
  link: { fontSize: 15, color: colors.accent, fontWeight: '600', paddingVertical: space.xs },
  input: { fontSize: 16, color: colors.text, minWidth: 120, textAlign: 'right' },
});
