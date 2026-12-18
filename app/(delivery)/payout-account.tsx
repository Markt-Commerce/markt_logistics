import Icon from '../../components/Icon';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import Button from '../../components/Button';
import { colors, radius, spacing, typography } from '../../components/theme';
import apiService from '../../services/api';
import { Bank } from '../../types';

/**
 * Payment-at-handover: where a rider's money goes.
 *
 * Under the model Paystack approved for Markt's live account, a rider is paid
 * their share of each delivery directly to a Paystack subaccount at the moment
 * the buyer pays at the door -- there is no wallet float to settle later. So a
 * rider cannot accept jobs until they have told us which bank account to pay.
 * This screen takes those details, verifies the account name against the bank,
 * and registers the subaccount (POST /partners/me/payout-account).
 */

function initials(name: string): string {
  const words = name.trim().split(/\s+/).slice(0, 2);
  return words.map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';
}

type Step = 'bank' | 'account';

export default function PayoutAccountScreen() {
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [alreadySetUp, setAlreadySetUp] = useState(false);

  const [banks, setBanks] = useState<Bank[]>([]);
  const [banksLoading, setBanksLoading] = useState(false);
  const [banksFailed, setBanksFailed] = useState(false);
  const [bankQuery, setBankQuery] = useState('');

  const [step, setStep] = useState<Step>('bank');
  const [selectedBank, setSelectedBank] = useState<Bank | null>(null);
  const [accountNumber, setAccountNumber] = useState('');
  const [resolvedName, setResolvedName] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const loadBanks = useCallback(async () => {
    setBanksLoading(true);
    setBanksFailed(false);
    try {
      setBanks(await apiService.getBanks());
    } catch (error) {
      console.error('Could not load banks:', error);
      setBanksFailed(true);
    } finally {
      setBanksLoading(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const me = await apiService.getCurrentPartner();
        // undefined (unknown) is treated as not-yet-set-up so the rider can
        // still reach the form; only an explicit true short-circuits it.
        if (me.hasPayoutAccount === true) {
          setAlreadySetUp(true);
          return;
        }
      } catch (error) {
        console.warn('Could not check payout status:', error);
      } finally {
        setLoading(false);
      }
      loadBanks();
    })();
  }, [loadBanks]);

  const visibleBanks = useMemo(() => {
    const q = bankQuery.trim().toLowerCase();
    if (!q) return banks;
    return banks.filter((b) => b.name.toLowerCase().includes(q));
  }, [banks, bankQuery]);

  const pickBank = (bank: Bank) => {
    setSelectedBank(bank);
    setAccountNumber('');
    setResolvedName(null);
    setVerifyError(null);
    setSubmitError(null);
    setStep('account');
  };

  const handleVerify = async () => {
    if (!selectedBank || accountNumber.length < 10) return;
    setVerifying(true);
    setResolvedName(null);
    setVerifyError(null);
    const notFound =
      'We could not verify that account. Check the number and the bank, then try again.';
    try {
      const resolved = await apiService.resolveBankAccount(accountNumber, selectedBank.code);
      if (resolved.resolved && resolved.accountName) {
        setResolvedName(resolved.accountName);
      } else {
        setVerifyError(notFound);
      }
    } catch (error) {
      console.warn('Error resolving account:', error);
      setVerifyError(notFound);
    } finally {
      setVerifying(false);
    }
  };

  const handleSave = async () => {
    if (!selectedBank || !resolvedName) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await apiService.registerPayoutAccount({
        bankCode: selectedBank.code,
        accountNumber,
        accountName: resolvedName,
      });
      // Saving is the only reason to be here, so go straight back to where
      // the rider was trying to accept.
      router.back();
    } catch (error: any) {
      setSubmitError(error?.message || 'Could not set up that account. Try again.');
      setSubmitting(false);
    }
  };

  const renderHeader = (title: string, onBack: () => void) => (
    <View style={styles.header}>
      <TouchableOpacity onPress={onBack} hitSlop={8} accessibilityRole="button" accessibilityLabel="Go back">
        <Icon name="arrow-back" size={22} color={colors.textPrimary} />
      </TouchableOpacity>
      <Text style={styles.headerTitle}>{title}</Text>
      <View style={{ width: 22 }} />
    </View>
  );

  if (loading) {
    return (
      <SafeAreaView style={styles.screen} edges={['top']}>
        <ActivityIndicator color={colors.primary} style={{ flex: 1 }} />
      </SafeAreaView>
    );
  }

  if (alreadySetUp) {
    return (
      <SafeAreaView style={styles.screen} edges={['top']}>
        {renderHeader('Payout account', () => router.back())}
        <View style={styles.centered}>
          <Icon name="check-circle" size={40} color={colors.success} />
          <Text style={styles.doneTitle}>You&apos;re set up</Text>
          <Text style={styles.doneBody}>
            Your payout account is ready. Your earnings from each delivery are paid to it
            automatically.
          </Text>
          <Button label="Done" onPress={() => router.back()} style={{ marginTop: spacing.lg }} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.screen} edges={['top']}>
      {renderHeader(
        step === 'bank' ? 'Choose your bank' : 'Account details',
        () => (step === 'account' ? setStep('bank') : router.back()),
      )}

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {step === 'bank' ? (
          <View style={{ flex: 1 }}>
            <View style={styles.introWrap}>
              <Text style={styles.intro}>
                Add the bank account where you want your delivery earnings paid. You pick a bank,
                we confirm the account name, and you&apos;re set.
              </Text>
            </View>
            <View style={styles.searchWrap}>
              <Icon name="search" size={18} color={colors.textMuted} />
              <TextInput
                style={styles.searchInput}
                value={bankQuery}
                onChangeText={setBankQuery}
                placeholder="Search banks"
                placeholderTextColor={colors.textMuted}
                autoCorrect={false}
              />
            </View>

            {banksLoading ? (
              <ActivityIndicator color={colors.primary} style={{ marginTop: 20 }} />
            ) : banksFailed ? (
              <View style={styles.centered}>
                <Text style={styles.bankEmpty}>We could not load the list of banks.</Text>
                <Button label="Try again" variant="outline" onPress={loadBanks} style={{ marginTop: 12 }} />
              </View>
            ) : (
              <ScrollView
                contentContainerStyle={styles.bankList}
                keyboardShouldPersistTaps="handled"
              >
                {visibleBanks.length === 0 ? (
                  <Text style={styles.bankEmpty}>No bank matches “{bankQuery.trim()}”.</Text>
                ) : (
                  visibleBanks.map((bank) => (
                    <TouchableOpacity
                      key={bank.id ?? `${bank.code}-${bank.slug ?? bank.name}`}
                      style={styles.bankRow}
                      onPress={() => pickBank(bank)}
                    >
                      <View style={styles.bankMono}>
                        <Text style={styles.bankMonoText}>{initials(bank.name)}</Text>
                      </View>
                      <Text style={styles.bankName} numberOfLines={1}>
                        {bank.name}
                      </Text>
                      <Icon name="chevron-right" size={20} color={colors.textMuted} />
                    </TouchableOpacity>
                  ))
                )}
              </ScrollView>
            )}
          </View>
        ) : (
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <TouchableOpacity onPress={() => setStep('bank')} style={styles.backRow}>
              <Icon name="arrow-back" size={18} color={colors.textSecondary} />
              <Text style={styles.backText}>{selectedBank?.name}</Text>
            </TouchableOpacity>

            <Text style={styles.label}>ACCOUNT NUMBER</Text>
            <TextInput
              style={styles.input}
              value={accountNumber}
              onChangeText={(text) => {
                setAccountNumber(text.replace(/[^0-9]/g, ''));
                setResolvedName(null);
                setVerifyError(null);
                setSubmitError(null);
              }}
              keyboardType="number-pad"
              maxLength={10}
              placeholder="0123456789"
              placeholderTextColor={colors.textMuted}
            />
            <Button
              label={verifying ? 'Verifying…' : 'Verify account'}
              onPress={handleVerify}
              disabled={accountNumber.length < 10 || verifying}
              loading={verifying}
              variant="outline"
              style={{ marginTop: 10 }}
            />
            {!!verifyError && <Text style={styles.inputError}>{verifyError}</Text>}

            {resolvedName && (
              <>
                <View style={styles.resolvedRow}>
                  <Icon name="check-circle" size={16} color={colors.success} />
                  <Text style={styles.resolvedText}>{resolvedName}</Text>
                </View>
                {!!submitError && <Text style={styles.inputError}>{submitError}</Text>}
                <Button
                  label={submitting ? 'Saving…' : 'Save payout account'}
                  onPress={handleSave}
                  disabled={submitting}
                  loading={submitting}
                  style={{ marginTop: spacing.md }}
                />
                <Text style={styles.disclaimer}>
                  This is where your delivery earnings are paid. You can only set it once from
                  here — contact support to change it later.
                </Text>
              </>
            )}
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.screenX,
    paddingVertical: 12,
  },
  headerTitle: { ...typography.subtitle, color: colors.textPrimary },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.screenX },
  doneTitle: { ...typography.subtitle, color: colors.textPrimary, marginTop: spacing.md },
  doneBody: { ...typography.body, color: colors.textSecondary, textAlign: 'center', marginTop: 8 },
  introWrap: { paddingHorizontal: spacing.screenX, paddingBottom: spacing.sm },
  intro: { ...typography.body, color: colors.textSecondary },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: spacing.screenX,
    paddingHorizontal: 12,
    height: 44,
    borderRadius: radius,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  searchInput: { flex: 1, ...typography.body, color: colors.textPrimary },
  bankList: { paddingHorizontal: spacing.screenX, paddingTop: spacing.sm, paddingBottom: 40 },
  bankEmpty: { ...typography.body, color: colors.textMuted, textAlign: 'center', marginTop: 24 },
  bankRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  bankMono: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.primaryMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bankMonoText: { ...typography.caption, color: colors.primaryText, fontWeight: '700' },
  bankName: { flex: 1, ...typography.body, color: colors.textPrimary },
  content: { paddingHorizontal: spacing.screenX, paddingBottom: 40 },
  backRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 12 },
  backText: { ...typography.body, color: colors.textSecondary, fontWeight: '600' },
  label: { ...typography.label, color: colors.textMuted, marginTop: spacing.sm, marginBottom: 8 },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius,
    paddingHorizontal: 14,
    height: 48,
    ...typography.body,
    color: colors.textPrimary,
  },
  inputError: { ...typography.caption, color: colors.error, marginTop: 8 },
  resolvedRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: spacing.md },
  resolvedText: { ...typography.body, color: colors.textPrimary, fontWeight: '700' },
  disclaimer: { ...typography.caption, color: colors.textMuted, marginTop: spacing.md },
});
