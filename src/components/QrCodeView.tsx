import { StyleSheet, Text, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';

import { colors, radius, space, typography } from '../constants/theme';

type QrCodeViewProps = {
  value: string;
  size?: number;
  label?: string;
};

export function QrCodeView({ value, size = 220, label }: QrCodeViewProps) {
  return (
    <View style={styles.wrap}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <View style={styles.qrBox}>
        <QRCode
          value={value}
          size={size}
          backgroundColor={colors.text}
          color={colors.bgPrimary}
          ecl="M"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    gap: space.md,
  },
  label: {
    color: colors.textMuted,
    fontSize: typography.meta,
    fontFamily: typography.fontFamilyMedium,
  },
  qrBox: {
    backgroundColor: colors.text,
    borderRadius: radius.card,
    padding: space.md + 2,
  },
});
