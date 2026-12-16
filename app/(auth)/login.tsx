/**
 * Sign in: phone, then the code we send back.
 *
 * Rewritten onto the shared tokens in components/theme.ts. It had its own
 * orange (#e26136, not the brand's #E94C2A), its own spacing and its own
 * button, so the first screen a rider ever sees was the one screen that
 * looked like a different app.
 *
 * Several things on it were also decoration rather than function:
 *
 *  - "Resend in 00:45" was a hardcoded string. Nothing counted down and
 *    nothing resent, so a rider whose code never arrived had no way forward
 *    except killing the app.
 *  - "Change Phone Number", "Register as Partner", "Help Center" and
 *    "Privacy Policy" were all touchables with no handler.
 *  - Pasting the code did nothing useful: each box took one character, so a
 *    six-digit code from the SMS filled the first box and dropped the rest.
 *  - Failures arrived as system alerts, which cover the field you need to
 *    correct and say nothing about which one was wrong.
 *  - No keyboard avoidance, so on a short screen the keyboard sat on top of
 *    the code boxes.
 */

import Icon from '../../components/Icon';
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useRouter } from "expo-router";
import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import Button from "../../components/Button";
import { colors, radius, shadow, spacing, typography } from "../../components/theme";
import { useAuth } from "../../contexts/auth";
import apiService from "../../services/api";

/** How long before the code can be sent again. */
const RESEND_SECONDS = 45;

const OTP_LENGTH = 6;

const COUNTRIES = [
  // Lengths are the national number *without* its leading zero, which is
  // what the backend expects appended to the dial code. A rider who types
  // the zero out of habit is not wrong, so it is stripped rather than
  // rejected -- see normalisePhone.
  { name: "Nigeria", code: "+234", flag: "🇳🇬", dialLength: 10 },
  { name: "Ghana", code: "+233", flag: "🇬🇭", dialLength: 9 },
  { name: "Kenya", code: "+254", flag: "🇰🇪", dialLength: 9 },
  { name: "Senegal", code: "+221", flag: "🇸🇳", dialLength: 9 },
  { name: "Ivory Coast", code: "+225", flag: "🇨🇮", dialLength: 8 },
  { name: "Cameroon", code: "+237", flag: "🇨🇲", dialLength: 9 },
  { name: "South Africa", code: "+27", flag: "🇿🇦", dialLength: 9 },
  { name: "Uganda", code: "+256", flag: "🇺🇬", dialLength: 9 },
  { name: "Tanzania", code: "+255", flag: "🇹🇿", dialLength: 9 },
  { name: "Ethiopia", code: "+251", flag: "🇪🇹", dialLength: 9 },
  { name: "Rwanda", code: "+250", flag: "🇷🇼", dialLength: 9 },
  { name: "Benin", code: "+229", flag: "🇧🇯", dialLength: 8 },
  { name: "Burkina Faso", code: "+226", flag: "🇧🇫", dialLength: 8 },
  { name: "Mali", code: "+223", flag: "🇲🇱", dialLength: 8 },
  { name: "Niger", code: "+227", flag: "🇳🇪", dialLength: 8 },
  { name: "Togo", code: "+228", flag: "🇹🇬", dialLength: 8 },
  { name: "Liberia", code: "+231", flag: "🇱🇷", dialLength: 8 },
  { name: "Sierra Leone", code: "+232", flag: "🇸🇱", dialLength: 8 },
  { name: "Guinea", code: "+224", flag: "🇬🇳", dialLength: 8 },
  { name: "DRC", code: "+243", flag: "🇨🇩", dialLength: 9 },
];

type Country = (typeof COUNTRIES)[number];

/** Digits only, without the leading zero people type out of habit. */
function normalisePhone(raw: string): string {
  return raw.replace(/\D/g, "").replace(/^0+/, "");
}

/** Where the code went, in the rider's words.
 *
 * The server sends the code by SMS or, failing that, to the rider's email,
 * and says which: "OTP sent by SMS to the number ending 0101" or "OTP sent
 * to k***@example.com". The screen used to say "Sent to <number>" either
 * way, so a rider whose code went to email sat waiting for a text. */
function describeDelivery(message?: string): string | null {
  const text = (message ?? "").trim();
  const sms = text.match(/number ending\s+(\d+)/i);
  if (sms) return `We texted a code to the number ending ${sms[1]}.`;
  const email = text.match(/sent to\s+(\S+@\S+)/i);
  if (email) return `We emailed a code to ${email[1]}. Check your inbox.`;
  return null;
}

function formatCountdown(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export default function LoginScreen() {
  const router = useRouter();
  const { signIn } = useAuth();

  const [phone, setPhone] = useState("");
  const [country, setCountry] = useState<Country>(COUNTRIES[0]);
  const [pickerOpen, setPickerOpen] = useState(false);

  const [step, setStep] = useState<"phone" | "code">("phone");
  // One input holds the whole code; the six boxes are drawn from it.
  // Six separate inputs had to hand focus along on every keystroke, and a
  // fast typist -- or an SMS autofill, which arrives as one burst -- got
  // ahead of that and lost digits.
  const [code, setCode] = useState("");
  const codeInput = useRef<TextInput | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);

  const phoneValid = phone.length === country.dialLength;
  const codeComplete = code.length === OTP_LENGTH;
  const fullNumber = `${country.code}${phone}`.replace("+", "");

  // The resend countdown. A real one: it starts when a code is sent and the
  // button below is genuinely disabled until it reaches zero.
  useEffect(() => {
    if (secondsLeft <= 0) return;
    const id = setInterval(() => setSecondsLeft((s) => (s > 0 ? s - 1 : 0)), 1000);
    return () => clearInterval(id);
  }, [secondsLeft]);

  const sendCode = useCallback(
    async ({ resend = false }: { resend?: boolean } = {}) => {
      setError(null);
      if (resend) setResending(true);
      else setBusy(true);
      try {
        const response = await apiService.sendOtp(fullNumber);
        if (response.status !== "success") {
          // Not "try again in a moment". The two things that land here are
          // a number that is not registered and an address the code cannot
          // be delivered to, and waiting fixes neither -- so saying so sends
          // riders round a loop that can never end. The server's own message
          // is the specific one where it has something specific to say.
          setError(
            response.message ||
              "We could not send a code to that number. Check the digits, " +
                "or contact support if they are right."
          );
          return;
        }
        setSentTo(describeDelivery(response.message));
        setSecondsLeft(RESEND_SECONDS);
        setStep("code");
        // Moving to the next screen is the confirmation. An alert saying
        // "code sent" only adds a tap between the rider and the box they
        // now have to type into.
      } catch {
        // This one genuinely is worth retrying: the request never landed.
        setError("We could not reach Markt. Check your connection and try again.");
      } finally {
        setResending(false);
        setBusy(false);
      }
    },
    [fullNumber]
  );

  const onCodeChange = (value: string) => {
    const next = value.replace(/\D/g, "").slice(0, OTP_LENGTH);
    setCode(next);
    if (next) setError(null);
    // The last digit is the rider saying "go": no need to also find and
    // tap a button with a parcel in the other hand.
    if (next.length === OTP_LENGTH && !busy) verify(next);
  };

  const verify = async (entered: string = code) => {
    if (entered.length !== OTP_LENGTH) return;
    setBusy(true);
    setError(null);
    try {
      const response = await apiService.login(fullNumber, entered);
      await AsyncStorage.setItem("partner", JSON.stringify(response.partner));
      await signIn(response.access_token);
      router.replace("/(delivery)/availability-toggle");
    } catch {
      // Inline, next to the boxes, rather than an alert over them.
      setError("That code did not work. Check it, or send a new one.");
      setCode("");
      codeInput.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  const backToPhone = () => {
    setStep("phone");
    setCode("");
    setSentTo(null);
    setError(null);
    setSecondsLeft(0);
  };

  return (
    <SafeAreaView style={styles.screen}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {step === "phone" ? (
            <>
              <View style={styles.brand}>
                <View style={styles.lockup}>
                  <Image
                    source={require("../../assets/images/app-mark.png")}
                    style={styles.mark}
                    accessibilityIgnoresInvertColors
                  />
                  <View>
                    <Image
                      source={require("../../assets/images/markt-wordmark.png")}
                      style={styles.wordmark}
                      tintColor={colors.textPrimary}
                      accessibilityLabel="Markt"
                    />
                    <Text style={styles.wordmarkSub}>Rider</Text>
                  </View>
                </View>
              </View>

              <Text style={styles.heading}>Sign in to start earning</Text>
              <Text style={styles.sub}>
                We will send a six-digit code to sign you in.
              </Text>

              <Text style={styles.label}>PHONE NUMBER</Text>
              <View style={styles.phoneRow}>
                <Pressable
                  style={styles.countryButton}
                  onPress={() => setPickerOpen(true)}
                  accessibilityRole="button"
                  accessibilityLabel={`Country: ${country.name}`}
                >
                  <Text style={styles.flag}>{country.flag}</Text>
                  <Text style={styles.dial}>{country.code}</Text>
                  <Icon name="expand-more" size={18} color={colors.textMuted} />
                </Pressable>
                <TextInput
                  style={[styles.input, styles.flex]}
                  placeholder={"0".repeat(country.dialLength)}
                  placeholderTextColor={colors.textMuted}
                  keyboardType="phone-pad"
                  textContentType="telephoneNumber"
                  autoComplete="tel"
                  maxLength={country.dialLength + 1}
                  value={phone}
                  onChangeText={(v) => {
                    setPhone(normalisePhone(v).slice(0, country.dialLength));
                    setError(null);
                  }}
                  editable={!busy}
                  returnKeyType="go"
                  onSubmitEditing={() => phoneValid && sendCode()}
                />
              </View>

              {error ? <Text style={styles.error}>{error}</Text> : null}

              <Button
                label="Send code"
                onPress={() => sendCode()}
                loading={busy}
                disabled={!phoneValid}
                style={styles.cta}
                icon={
                  <Icon name="arrow-forward" size={18} color="#fff" />
                }
              />

              <Text style={styles.legal}>
                By continuing you agree to Markt&apos;s partner terms.
              </Text>
            </>
          ) : (
            <>
              <Pressable
                style={styles.back}
                onPress={backToPhone}
                accessibilityRole="button"
                accessibilityLabel="Back to phone number"
                hitSlop={8}
              >
                <Icon name="arrow-back" size={22} color={colors.textPrimary} />
              </Pressable>

              <Text style={styles.heading}>Enter your code</Text>
              <Text style={styles.sub}>
                {sentTo ?? "We sent it to"}{" "}
                {!sentTo && (
                  <Text style={styles.subStrong}>
                    {country.code} {phone}
                  </Text>
                )}
              </Text>

              <Pressable
                style={styles.codeRow}
                onPress={() => codeInput.current?.focus()}
                accessible={false}
              >
                {Array.from({ length: OTP_LENGTH }, (_, index) => {
                  const digit = code[index] ?? "";
                  const current =
                    index === Math.min(code.length, OTP_LENGTH - 1);
                  return (
                    <View
                      key={index}
                      style={[
                        styles.codeBox,
                        digit ? styles.codeBoxFilled : null,
                        current && !error ? styles.codeBoxCurrent : null,
                        error ? styles.codeBoxError : null,
                      ]}
                    >
                      <Text style={styles.codeDigit}>{digit}</Text>
                    </View>
                  );
                })}
                {/* The real input: invisible, laid over the boxes so a tap
                    anywhere on them focuses it. */}
                <TextInput
                  ref={codeInput}
                  style={styles.codeInput}
                  value={code}
                  onChangeText={onCodeChange}
                  keyboardType="number-pad"
                  maxLength={OTP_LENGTH}
                  textContentType="oneTimeCode"
                  autoComplete="sms-otp"
                  autoFocus
                  caretHidden
                  editable={!busy}
                  accessibilityLabel="Six-digit code"
                />
              </Pressable>

              {error ? <Text style={styles.error}>{error}</Text> : null}

              <Button
                label="Verify and continue"
                onPress={() => verify()}
                loading={busy}
                disabled={!codeComplete}
                style={styles.cta}
              />

              <View style={styles.resendRow}>
                {secondsLeft > 0 ? (
                  <Text style={styles.resendWaiting}>
                    Didn&apos;t get it? You can resend in{" "}
                    {formatCountdown(secondsLeft)}
                  </Text>
                ) : (
                  <Pressable
                    onPress={() => sendCode({ resend: true })}
                    disabled={resending}
                    accessibilityRole="button"
                    hitSlop={8}
                  >
                    <Text style={styles.resendAction}>
                      {resending ? "Sending…" : "Send a new code"}
                    </Text>
                  </Pressable>
                )}
              </View>

              <Pressable onPress={backToPhone} hitSlop={8} accessibilityRole="button">
                <Text style={styles.changeNumber}>Use a different number</Text>
              </Pressable>
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal
        visible={pickerOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setPickerOpen(false)}
      >
        <Pressable style={styles.scrim} onPress={() => setPickerOpen(false)} />
        <SafeAreaView style={styles.sheet} edges={["bottom"]}>
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle}>Country</Text>
            <Pressable onPress={() => setPickerOpen(false)} hitSlop={8}>
              <Icon name="close" size={22} color={colors.textPrimary} />
            </Pressable>
          </View>
          <FlatList
            data={COUNTRIES}
            keyExtractor={(item) => item.code}
            renderItem={({ item }) => {
              const selected = item.code === country.code;
              return (
                <Pressable
                  style={styles.countryRow}
                  onPress={() => {
                    setCountry(item);
                    setPhone("");
                    setPickerOpen(false);
                  }}
                >
                  <Text style={styles.flag}>{item.flag}</Text>
                  <Text style={styles.countryName}>{item.name}</Text>
                  <Text style={styles.countryDial}>{item.code}</Text>
                  {selected ? (
                    <Icon name="check" size={20} color={colors.primaryText} />
                  ) : null}
                </Pressable>
              );
            }}
          />
        </SafeAreaView>
      </Modal>

      {busy && step === "code" ? (
        <View style={styles.blocker} pointerEvents="none">
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  screen: { flex: 1, backgroundColor: colors.background },
  content: {
    flexGrow: 1,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
  },

  brand: { alignItems: "flex-start", marginBottom: spacing.lg },
  lockup: { flexDirection: "row", alignItems: "center", gap: 12 },
  mark: { width: 52, height: 52, borderRadius: 12 },
  // The web's wordmark mask, 649x196.
  wordmark: { height: 26, width: (26 * 649) / 196 },
  wordmarkSub: {
    ...typography.caption,
    fontWeight: "600",
    color: colors.textSecondary,
    marginTop: 2,
  },

  heading: { ...typography.title, fontSize: 24, color: colors.textPrimary },
  sub: {
    ...typography.secondary,
    color: colors.textSecondary,
    marginTop: spacing.base,
    marginBottom: spacing.md,
    lineHeight: 20,
  },
  subStrong: { color: colors.textPrimary, fontWeight: "600" },

  label: {
    ...typography.label,
    color: colors.textMuted,
    marginBottom: spacing.base,
  },
  phoneRow: { flexDirection: "row", gap: spacing.base },
  countryButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 52,
    paddingHorizontal: spacing.sm,
    borderRadius: radius,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  flag: { fontSize: 20 },
  dial: { ...typography.bodyBold, color: colors.textPrimary },
  input: {
    height: 52,
    borderRadius: radius,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.sm,
    fontSize: 17,
    fontWeight: "600",
    color: colors.textPrimary,
    letterSpacing: 0.5,
  },

  cta: { marginTop: spacing.md },
  legal: {
    ...typography.caption,
    color: colors.textMuted,
    marginTop: spacing.md,
    lineHeight: 18,
  },

  back: {
    width: 40,
    height: 40,
    justifyContent: "center",
    marginBottom: spacing.sm,
    marginLeft: -8,
  },
  codeRow: { flexDirection: "row", gap: spacing.base },
  codeBox: {
    flex: 1,
    height: 60,
    borderRadius: radius,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  codeBoxFilled: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryMuted,
  },
  codeBoxCurrent: { borderColor: colors.textPrimary },
  codeBoxError: { borderColor: colors.error },
  codeDigit: { fontSize: 22, fontWeight: "700", color: colors.textPrimary },
  codeInput: {
    ...StyleSheet.absoluteFill,
    opacity: 0.011,
    color: "transparent",
  },

  error: {
    ...typography.secondary,
    color: colors.error,
    marginTop: spacing.sm,
  },

  resendRow: { alignItems: "center", marginTop: spacing.md },
  resendWaiting: { ...typography.secondary, color: colors.textSecondary },
  resendAction: {
    ...typography.bodyBold,
    fontSize: 14,
    color: colors.primaryText,
  },
  changeNumber: {
    ...typography.secondary,
    color: colors.textSecondary,
    textAlign: "center",
    marginTop: spacing.sm,
    textDecorationLine: "underline",
  },

  scrim: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" },
  sheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    maxHeight: "70%",
    ...shadow,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  sheetTitle: { ...typography.subtitle, color: colors.textPrimary },
  countryRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  countryName: { ...typography.body, color: colors.textPrimary, flex: 1 },
  countryDial: { ...typography.secondary, color: colors.textSecondary },

  blocker: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.4)",
  },
});
