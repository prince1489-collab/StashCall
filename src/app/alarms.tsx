import { ScrollView, StyleSheet } from 'react-native';

import { AlarmCheck } from '../ui/AlarmCheck';
import { space } from '../ui/theme';

/** Settings → Check alarms, and where Today sends you when the phone would hold an alarm back. */
export default function Alarms() {
  return (
    <ScrollView contentContainerStyle={styles.container}>
      <AlarmCheck />
    </ScrollView>
  );
}

const styles = StyleSheet.create({ container: { padding: space.l, paddingBottom: 48 } });
