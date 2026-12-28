import { StyleSheet, Text, TextInput } from 'react-native';

import { BUS_RIDE_MINUTES } from '../domain/bus';
import type { BusLeg, LocalDateTime } from '../domain/types';
import { DateTimeRow, MinutesStepper, Row } from './Form';
import { colors, space } from './theme';

/**
 * A bus to or from the airport on a flight: filled in from its ticket, or
 * typed. `start` is a sensible time to begin with when adding one by hand.
 */
export function BusFields({
  bus,
  way,
  start,
  endLabel,
  onChange,
}: {
  bus?: BusLeg;
  way: 'to' | 'from';
  start: LocalDateTime;
  /** "home", "the hotel": the other end of the walk or taxi from the stop. */
  endLabel: string;
  onChange: (bus: BusLeg | undefined) => void;
}) {
  if (!bus) {
    return (
      <Text style={styles.link} onPress={() => onChange({ departure: start })} accessibilityRole="button">
        + Taking a bus {way === 'to' ? 'to' : 'from'} the airport
      </Text>
    );
  }
  const set = (patch: Partial<BusLeg>) => onChange({ ...bus, ...patch });
  const text = (label: string, key: 'from' | 'to' | 'operator' | 'service', placeholder: string) => (
    <Row label={label}>
      <TextInput
        value={bus[key] ?? ''}
        onChangeText={(v) => set({ [key]: v || undefined })}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        style={styles.input}
        accessibilityLabel={label}
      />
    </Row>
  );
  return (
    <>
      <DateTimeRow label="Bus leaves" value={bus.departure} onChange={(departure) => set({ departure })} />
      {text('Bus from', 'from', way === 'to' ? 'Solihull' : 'Heathrow T5')}
      <DateTimeRow label="Bus arrives" hint={bus.arrives ? undefined : 'Optional'} value={bus.arrives ?? bus.departure} onChange={(arrives) => set({ arrives })} />
      {text('Bus to', 'to', way === 'to' ? 'Heathrow T5' : 'Solihull')}
      {text('Bus company', 'operator', 'National Express')}
      {text('Bus number', 'service', 'Optional')}
      <MinutesStepper
        label={way === 'to' ? `From ${endLabel} to the bus` : `From the bus to ${endLabel}`}
        value={bus.rideMinutes ?? BUS_RIDE_MINUTES}
        onChange={(rideMinutes) => set({ rideMinutes })}
        step={5}
      />
      <Text style={[styles.link, styles.remove]} onPress={() => onChange(undefined)} accessibilityRole="button">
        Remove the bus
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  link: { fontSize: 15, color: colors.accent, fontWeight: '600', paddingHorizontal: space.l, paddingVertical: space.m },
  remove: { color: colors.danger },
  input: { fontSize: 16, color: colors.text, minWidth: 140, flexShrink: 1, textAlign: 'right' },
});
