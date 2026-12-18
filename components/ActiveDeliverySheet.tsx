import Icon from './Icon';
import BottomSheet, { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import React, { useMemo, useState } from 'react';
import { Dimensions, Image, Linking, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { DeliveryStop } from '../types';
import Button from './Button';
import SectionHeader from './SectionHeader';
import SlideToConfirm from './SlideToConfirm';
import { canNavigateTo, openDirections } from '../utils/navigation';
import StatusPill from './StatusPill';
import { colors, radius, shadow, TAB_BAR_HEIGHT, typography } from './theme';

/** The statuses that mean a stop is behind the rider.
 *
 * Four vocabularies meet here: run pickups are lowercase
 * (pending/arrived/picked_up), run dropoffs carry a pod_status
 * (pending/qr_issued/delivered), and assignment stops are uppercase
 * (PENDING/ARRIVED_PICKUP/PICKED_UP, ... /COMPLETED). Rather than teach the
 * sheet all four, it only has to know which ones are finished -- everything
 * else is still ahead. */
const DONE_STATUSES = new Set([
  'picked_up',
  'PICKED_UP',
  'delivered',
  'DELIVERED',
  'completed',
  'COMPLETED',
]);

function isDone(status: string): boolean {
  return DONE_STATUSES.has(status);
}

interface ScreenActions {
  refreshing?: boolean;
  onRefresh?: () => void;
  dangerActionLabel?: string;
  onDangerAction?: () => void;
}

interface ParcelLine {
  name: string;
  quantity: number;
  variant?: string | null;
}

interface ActiveDeliverySheetProps {
  headerTitle: string;
  headerSubtitle?: string;
  stops: DeliveryStop[];
  screenActions?: ScreenActions;
  /** The order number. What the shop looks this parcel up by, and the
   *  only string on the screen that both sides can read off. */
  reference?: string | null;
  /** What is in the bag, line by line. A rider handed a parcel had a
   *  count and nothing to check it against. */
  parcel?: ParcelLine[];
}

// The persistent map+sheet experience shared by both single-order and
// batch-run active deliveries (see agile-waddling-pie.md for why this
// replaces 4 separate screens). Plain BottomSheet, not BottomSheetModal --
// this sheet IS the screen, not a transient overlay.
export default function ActiveDeliverySheet({
  headerTitle,
  headerSubtitle,
  stops,
  screenActions,
  reference,
  parcel,
}: ActiveDeliverySheetProps) {
  // The resting height is the summary's own -- the next stop, its
  // directions and the slider -- plus the tab bar drawn over the sheet.
  // A fixed 22% stopped short of all three, so the one control a rider
  // needs right now sat under the tab bar until they dragged it up.
  const [summaryHeight, setSummaryHeight] = useState(0);
  const snapPoints = useMemo(() => {
    const screen = Dimensions.get('window').height;
    if (!summaryHeight) return ['34%', '82%'];
    const resting = Math.min(summaryHeight + TAB_BAR_HEIGHT + 28, screen * 0.6);
    return [resting, '82%'];
  }, [summaryHeight]);
  const [busyStopId, setBusyStopId] = useState<string | null>(null);

  // The currently actionable stop -- adapters (assignmentToStops/
  // runToStops) only attach onPrimaryAction to the one stop that's
  // actually next, respecting each flow's own gating rules.
  const nextStop = stops.find((s) => s.onPrimaryAction);
  const doneCount = stops.filter((s) => isDone(s.status)).length;
  // Once collected, "check these before you accept" is advice for a
  // moment that has passed; the list is still worth having at the door.
  const collected = stops.some((s) => s.kind === 'pickup' && isDone(s.status));

  const runStopAction = async (stop: DeliveryStop) => {
    if (!stop.onPrimaryAction || busyStopId) return;
    setBusyStopId(stop.id);
    try {
      await stop.onPrimaryAction();
    } finally {
      setBusyStopId(null);
    }
  };

  return (
    <BottomSheet
      index={0}
      snapPoints={snapPoints}
      enablePanDownToClose={false}
      enableDynamicSizing={false}
      handleIndicatorStyle={styles.handle}
      backgroundStyle={styles.sheetBackground}
    >
      {/* The scrollable is the sheet's own child, and the summary is a
          sticky first row inside it.

          It used to be wrapped in a BottomSheetView, which fixed an
          overlap and quietly broke scrolling: that component's
          container is `position: absolute` with left/top/right and no
          bottom, so it is only as tall as its content. A `flex: 1`
          scrollable inside a box with no bounded height lays out at
          full content height and never scrolls -- it just overflows and
          gets clipped by the sheet, which is why the last stop was cut
          in half and could not be reached. */}
      <BottomSheetScrollView
        style={{ flex: 1 }}
        stickyHeaderIndices={[0]}
        contentContainerStyle={[styles.listContent, { paddingBottom: TAB_BAR_HEIGHT + 24 }]}
        refreshControl={
          screenActions?.onRefresh ? (
            <RefreshControl
              refreshing={!!screenActions.refreshing}
              onRefresh={screenActions.onRefresh}
              tintColor={colors.primary}
            />
          ) : undefined
        }
      >
      <View
        style={styles.summary}
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          if (Math.abs(h - summaryHeight) > 4) setSummaryHeight(h);
        }}
      >
        <Text style={styles.headerTitle}>{headerTitle}</Text>
        {!!headerSubtitle && <Text style={styles.headerSubtitle}>{headerSubtitle}</Text>}

        {/* How far through the route the rider is. The list said "All stops
            (5)", which is the one thing about a route you can see by
            looking -- what you cannot see is how many are behind you. */}
        {stops.length > 0 && (
          <View style={styles.progress}>
            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  { width: `${(doneCount / stops.length) * 100}%` },
                ]}
              />
            </View>
            <Text style={styles.progressText}>
              {doneCount} of {stops.length} done
            </Text>
          </View>
        )}
        {nextStop ? (
          <>
            {/* One layout, whichever way the step is confirmed.
                This was two, and the tap variant had quietly become
                unreachable once every step became a swipe -- so a
                Directions link added to it would never have rendered.
                The heading, the stop and the directions are the same
                either way; only the control differs. */}
            <View style={styles.nextStack}>
              <Text style={styles.nextLabel}>Next</Text>
              <Text style={styles.nextTitle}>{nextStop.title}</Text>

              {/* Repeated from the route below on purpose: this is the
                  stop they are riding to right now, and the summary is
                  the part of the sheet that stays on screen when it is
                  collapsed. */}
              {canNavigateTo({ coords: nextStop.coords, label: nextStop.subtitle }) && (
                <Pressable
                  onPress={() =>
                    openDirections({ coords: nextStop.coords, label: nextStop.subtitle })
                  }
                  style={styles.directionsRow}
                  accessibilityRole="button"
                  accessibilityLabel={`Directions to ${nextStop.title}`}
                  hitSlop={8}
                >
                  <Icon name="directions" size={15} color={colors.primaryText} />
                  <Text style={styles.directionsText}>Directions</Text>
                </Pressable>
              )}

              {nextStop.confirmBySlide ? (
                // Full width and on its own line: a slider squeezed
                // beside a label has nowhere to travel.
                <SlideToConfirm
                  label={nextStop.primaryActionLabel ?? 'Slide to confirm'}
                  loading={busyStopId === nextStop.id}
                  onConfirm={() => runStopAction(nextStop)}
                />
              ) : (
                <Button
                  label={nextStop.primaryActionLabel ?? 'Continue'}
                  onPress={() => runStopAction(nextStop)}
                  loading={busyStopId === nextStop.id}
                />
              )}
            </View>
            {/* What the button commits them to, next to the button
                itself. Every action here was labelled with a state --
                "Arrived at pickup", "Confirm pickup" -- and a rider on
                their first delivery had nothing telling them what
                pressing it does, or what it tells the shop and the
                buyer. */}
            {!!nextStop.hint && <Text style={styles.nextHint}>{nextStop.hint}</Text>}
          </>
        ) : (
          <Text style={styles.nextTitle}>All stops handled</Text>
        )}
      </View>

        {/* What this delivery is, in the sheet rather than behind
            another tap. The rider needed the order number to be given
            the right bag and the contents to know it is the right bag,
            and neither was anywhere on this screen. */}
        {(!!reference || !!parcel?.length) && (
          <View style={styles.parcelCard}>
            {!!reference && (
              <View style={styles.parcelRefRow}>
                <Text style={styles.parcelRefLabel}>ORDER</Text>
                <Text style={styles.parcelRef} selectable>
                  {reference}
                </Text>
              </View>
            )}
            {!!parcel?.length && (
              <>
                <Text style={styles.parcelTitle}>
                  {collected
                    ? 'In the parcel'
                    : 'Check these before you accept the parcel'}
                </Text>
                {parcel.map((line, index) => (
                  <View key={`${line.name}-${index}`} style={styles.parcelLine}>
                    <Text style={styles.parcelQty}>{line.quantity}×</Text>
                    <Text style={styles.parcelName} numberOfLines={2}>
                      {line.name}
                      {line.variant ? ` · ${line.variant}` : ''}
                    </Text>
                  </View>
                ))}
              </>
            )}
          </View>
        )}

        <SectionHeader title={`Your route (${stops.length} stops)`} />
        {stops.map((stop, index) => {
          const done = isDone(stop.status);
          const isNext = nextStop?.id === stop.id;
          const last = index === stops.length - 1;

          return (
          <View key={stop.id} style={styles.stopRow}>
            <View style={styles.stopHeader}>
              {/* The rail: a marker per stop joined by a line, so the list
                  reads as a route rather than as rows that happen to be
                  stacked. Filled behind the rider, hollow ahead. */}
              <View style={styles.rail}>
                <View
                  style={[
                    styles.marker,
                    done && styles.markerDone,
                    isNext && styles.markerNext,
                  ]}
                >
                  {done ? (
                    <Icon name="check" size={14} color="#fff" />
                  ) : stop.image ? (
                    // The shop itself. A rider pulling up to a row of
                    // stalls is matching a picture, not reading a name --
                    // the marker was a generic storefront glyph for every
                    // pickup on the route.
                    <Image source={{ uri: stop.image }} style={styles.markerImage} />
                  ) : (
                    <Icon
                      name={stop.kind === 'pickup' ? 'storefront' : 'person-pin-circle'}
                      size={14}
                      color={isNext ? '#fff' : colors.textSecondary}
                    />
                  )}
                </View>
                {!last && (
                  <View style={[styles.railLine, done && styles.railLineDone]} />
                )}
              </View>
              <View style={{ flex: 1, paddingBottom: last ? 0 : 4 }}>
                <View style={styles.stopTopRow}>
                  <Text style={styles.stopKind}>
                    {stop.kind === 'pickup' ? 'PICK UP' : 'DROP OFF'}
                  </Text>
                  {/* A rider outside a shut shop, or at a gate with nobody
                      answering, has no other move. Hidden rather than
                      disabled when there is no number: a call button that
                      does nothing is worse than none. */}
                  {!!stop.phone && !done && (
                    <Pressable
                      style={styles.callButton}
                      onPress={() => Linking.openURL(`tel:${stop.phone}`)}
                      accessibilityRole="button"
                      accessibilityLabel={`Call ${stop.title}`}
                      hitSlop={8}
                    >
                      <Icon name="call" size={15} color={colors.primaryText} />
                      <Text style={styles.callText}>Call</Text>
                    </Pressable>
                  )}
                </View>
                <Text style={[styles.stopTitle, done && styles.stopTitleDone]}>
                  {stop.title}
                </Text>
                {/* The address is the thing to act on, so it is the
                    thing you tap. A rider had it on screen and no way
                    to use it: read it out, switch apps, type it in --
                    at a junction, one-handed. */}
                {!!stop.subtitle &&
                  (canNavigateTo({ coords: stop.coords, label: stop.subtitle }) ? (
                    <Pressable
                      onPress={() =>
                        openDirections({ coords: stop.coords, label: stop.subtitle })
                      }
                      style={styles.directionsRow}
                      accessibilityRole="button"
                      accessibilityLabel={`Directions to ${stop.subtitle}`}
                      hitSlop={6}
                    >
                      <Text style={styles.stopSubtitleLink}>{stop.subtitle}</Text>
                      <Icon name="directions" size={16} color={colors.primaryText} />
                    </Pressable>
                  ) : (
                    <Text style={styles.stopSubtitle}>{stop.subtitle}</Text>
                  ))}
                <StatusPill status={stop.status} />
                {/* Which parcel is this one's. On a batched run the
                    rider is carrying several bags from the same shop
                    and the only thing distinguishing them was a name
                    and an address -- neither of which is written on a
                    bag. The single-order sheet shows this once at the
                    top because there is only ever one. */}
                {!!stop.parcel?.length && !done && (
                  <View style={styles.stopParcel}>
                    {stop.parcel.map((line, lineIndex) => (
                      <Text key={`${line.name}-${lineIndex}`} style={styles.stopParcelLine}>
                        {line.quantity}× {line.name}
                        {line.variant ? ` · ${line.variant}` : ''}
                      </Text>
                    ))}
                  </View>
                )}

                {/* Already shown against the button in the summary for
                    the next stop; here it explains the ones that are not
                    actionable yet, which otherwise just look broken. */}
                {!!stop.hint && !isNext && !done && (
                  <Text style={styles.stopHint}>{stop.hint}</Text>
                )}
              </View>
            </View>
            {/* The next stop's action is already the big button in the
                summary above. Repeating it here put two identical
                "Arrived at pickup" buttons on screen, one of them the
                wrong weight. The secondary action still shows. */}
            {((stop.onPrimaryAction && !isNext) || stop.onSecondaryAction) && (
              <View style={styles.stopActions}>
                {/* A slider needs the full width to have any travel in
                    it -- sharing a row with "Report issue" left a thumb
                    with about forty pixels to cross, which is a tap
                    with extra steps. So it goes on its own line and the
                    secondary action sits above it. */}
                {/* Danger, not outline. Reporting a failed delivery
                    ends it: the buyer is told, the order comes off the
                    rider, and what happens next is somebody else's
                    decision. A neutral grey button sat next to the
                    slider as though it were the other half of a pair,
                    when it is the way out. Same red-on-transparent
                    treatment as Sign out. */}
                {stop.onSecondaryAction && (
                  <Button
                    label={stop.secondaryActionLabel ?? 'Report issue'}
                    onPress={stop.onSecondaryAction}
                    variant="danger"
                  />
                )}
                {stop.onPrimaryAction && !isNext && (
                  stop.confirmBySlide ? (
                    <SlideToConfirm
                      label={stop.primaryActionLabel ?? 'Slide to confirm'}
                      loading={busyStopId === stop.id}
                      onConfirm={() => runStopAction(stop)}
                    />
                  ) : (
                    <Button
                      label={stop.primaryActionLabel ?? 'Continue'}
                      onPress={() => runStopAction(stop)}
                      loading={busyStopId === stop.id}
                      variant="secondary"
                    />
                  )
                )}
              </View>
            )}
          </View>
          );
        })}

        {screenActions?.onDangerAction && (
          <Button
            label={screenActions.dangerActionLabel ?? 'Cancel'}
            onPress={screenActions.onDangerAction}
            variant="danger"
            style={styles.dangerButton}
          />
        )}
      </BottomSheetScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  sheetBackground: {
    backgroundColor: colors.background,
    ...shadow,
  },
  handle: {
    backgroundColor: colors.border,
    width: 40,
  },
  summary: {
    // Opaque, because it is a sticky row now -- the route would
    // otherwise scroll visibly underneath it.
    backgroundColor: colors.background,
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  headerTitle: {
    ...typography.subtitle,
    color: colors.textPrimary,
  },
  headerSubtitle: {
    ...typography.secondary,
    color: colors.textSecondary,
    marginTop: 2,
  },
  nextLabel: {
    ...typography.label,
    color: colors.textMuted,
    marginBottom: 4,
  },
  nextTitle: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  nextStack: { marginTop: 14, gap: 4 },
  nextHint: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: 10,
    lineHeight: 18,
  },
  listContent: {
    paddingHorizontal: 20,
  },
  stopRow: {
    paddingVertical: 12,
    // No divider: the rail runs through these rows and a hairline across it
    // chops the route into segments.
  },
  stopHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },

  progress: { marginTop: 12 },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  progressFill: {
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.primary,
  },
  progressText: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: 6,
  },

  rail: { alignItems: 'center', alignSelf: 'stretch' },
  marker: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Fills the marker circle, so a shop with a picture and one without
  // still line up on the same rail.
  markerImage: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.border,
  },
  markerDone: {
    backgroundColor: colors.textMuted,
    borderColor: colors.textMuted,
  },
  markerNext: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  railLine: {
    flex: 1,
    width: 2,
    minHeight: 12,
    marginTop: 2,
    backgroundColor: colors.border,
  },
  railLineDone: { backgroundColor: colors.textMuted },

  stopTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  callButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: colors.primaryMuted,
  },
  callText: { ...typography.caption, fontWeight: '700', color: colors.primaryText },
  stopKind: {
    ...typography.label,
    fontSize: 10,
    color: colors.textMuted,
    marginBottom: 2,
  },
  stopTitleDone: { color: colors.textSecondary },
  stopActions: {
    gap: 8,
    marginTop: 10,
    // Indented past the rail so the actions line up with the stop they
    // belong to rather than with the markers.
    marginLeft: 40,
  },
  stopIndex: {
    width: 28,
    height: 28,
    borderRadius: radius,
    backgroundColor: colors.bgMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stopIndexText: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '700',
  },
  stopTitle: {
    ...typography.bodyBold,
    color: colors.textPrimary,
  },
  directionsText: { ...typography.caption, color: colors.primaryText, fontWeight: '700' },
  directionsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginTop: 2,
    marginBottom: 6,
  },
  stopSubtitleLink: {
    ...typography.caption,
    color: colors.primaryText,
    flexShrink: 1,
    textDecorationLine: 'underline',
  },
  stopSubtitle: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: 2,
    marginBottom: 6,
  },
  parcelCard: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius,
    padding: 14,
    // The summary above is sticky, so the gap below it belongs to
    // whatever scrolls under it rather than to the summary itself.
    marginTop: 16,
    marginBottom: 20,
    gap: 6,
  },
  parcelRefRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  parcelRefLabel: { ...typography.label, fontSize: 10, color: colors.textMuted },
  parcelRef: { ...typography.bodyBold, color: colors.textPrimary },
  parcelTitle: { ...typography.caption, color: colors.textSecondary, marginTop: 4 },
  parcelLine: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  parcelQty: { ...typography.bodyBold, color: colors.primaryText, minWidth: 26 },
  parcelName: { ...typography.body, color: colors.textPrimary, flex: 1 },
  stopParcel: {
    marginTop: 8,
    paddingLeft: 10,
    borderLeftWidth: 2,
    borderLeftColor: colors.border,
    gap: 2,
  },
  stopParcelLine: { ...typography.caption, color: colors.textPrimary },
  stopHint: {
    ...typography.caption,
    color: colors.textMuted,
    marginTop: 6,
    lineHeight: 17,
  },
  dangerButton: { marginTop: 20 },
});
