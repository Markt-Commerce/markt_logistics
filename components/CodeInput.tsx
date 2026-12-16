/**
 * A six-digit code entry: one real input, drawn as six boxes.
 *
 * Used for the sign-in code and the buyer's delivery code. Six separate
 * inputs have to hand focus along on every keystroke, and a fast typist --
 * or an SMS autofill, which arrives as one burst -- gets ahead of that and
 * loses digits. One input cannot.
 */
import React, { forwardRef } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, radius, spacing } from './theme';

interface CodeInputProps {
  value: string;
  onChange: (digits: string) => void;
  length?: number;
  error?: boolean;
  editable?: boolean;
  autoFocus?: boolean;
  /** The sign-in code arrives by SMS; a delivery code does not. */
  oneTimeCode?: boolean;
  accessibilityLabel?: string;
}

const CodeInput = forwardRef<TextInput, CodeInputProps>(function CodeInput(
  {
    value,
    onChange,
    length = 6,
    error = false,
    editable = true,
    autoFocus = true,
    oneTimeCode = false,
    accessibilityLabel = 'Six-digit code',
  },
  ref
) {
  return (
    <Pressable
      style={styles.row}
      onPress={() => (ref && 'current' in ref ? ref.current?.focus() : undefined)}
      accessible={false}
    >
      {Array.from({ length }, (_, index) => {
        const digit = value[index] ?? '';
        const current = index === Math.min(value.length, length - 1);
        return (
          <View
            key={index}
            style={[
              styles.box,
              digit ? styles.boxFilled : null,
              current && !error ? styles.boxCurrent : null,
              error ? styles.boxError : null,
            ]}
          >
            <Text style={styles.digit}>{digit}</Text>
          </View>
        );
      })}
      {/* The real input: invisible, laid over the boxes so a tap anywhere
          on them focuses it. */}
      <TextInput
        ref={ref}
        style={styles.input}
        value={value}
        onChangeText={(v) => onChange(v.replace(/\D/g, '').slice(0, length))}
        keyboardType="number-pad"
        maxLength={length}
        textContentType={oneTimeCode ? 'oneTimeCode' : 'none'}
        autoComplete={oneTimeCode ? 'sms-otp' : 'off'}
        autoFocus={autoFocus}
        caretHidden
        editable={editable}
        accessibilityLabel={accessibilityLabel}
      />
    </Pressable>
  );
});

export default CodeInput;

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.base },
  box: {
    flex: 1,
    height: 60,
    borderRadius: radius,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxFilled: { borderColor: colors.primary, backgroundColor: colors.primaryMuted },
  boxCurrent: { borderColor: colors.textPrimary },
  boxError: { borderColor: colors.error },
  digit: { fontSize: 22, fontWeight: '700', color: colors.textPrimary },
  input: { ...StyleSheet.absoluteFill, opacity: 0.011, color: 'transparent' },
});
