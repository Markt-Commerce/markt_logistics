import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import ActiveDeliverySheet from '../../components/ActiveDeliverySheet';
import EmptyState from '../../components/EmptyState';
import LiveMap from '../../components/LiveMap';
import { colors, radius, shadow, typography } from '../../components/theme';
import apiService from '../../services/api';
import { Assignment, DeliveryStop, RunDetail } from '../../types';
import { assignmentToStops, runToStops } from '../../utils/deliveryStops';

/**
 * The shared map+sheet screen for both delivery models -- replaces
 * active-delivery-map.tsx, delivery-status-controls.tsx,
 * assignment-details.tsx, and run-details.tsx (see agile-waddling-pie.md).
 * `kind`+`id` select which backend entity to load; everything else is
 * driven off the shared DeliveryStop list built by the adapters in
 * utils/deliveryStops.ts.
 */
export default function ActiveDeliveryScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ kind?: 'order' | 'run'; id?: string }>();
  const [assignment, setAssignment] = useState<Assignment | null>(null);
  const [run, setRun] = useState<RunDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Opened from the Delivering tab there is no kind/id -- only a card on
  // Find work passes one. This screen used to read that as "nothing to
  // show" and told a rider with a parcel on the bike that they were not
  // carrying anything. Without params it now finds their work itself.
  const [carrying, setCarrying] = useState<Assignment[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [current, setCurrent] = useState<{ kind: 'order' | 'run'; id: string } | null>(null);

  const load = useCallback(async () => {
    try {
      let target: { kind: 'order' | 'run'; id: string } | null =
        params.kind && params.id ? { kind: params.kind, id: params.id } : null;

      if (!target) {
        // A run first: it is the bigger job, and a rider on one cannot
        // also be carrying single orders past the cap.
        const [activeRun, assignments] = await Promise.all([
          apiService.getActiveRun().catch(() => null),
          apiService.getActiveAssignments().catch(() => [] as Assignment[]),
        ]);
        const inHand = assignments.filter((a) => a.logisticalStatus !== 'COMPLETED');
        setCarrying(inHand);
        if (activeRun?.run_id) {
          target = { kind: 'run', id: activeRun.run_id };
        } else if (inHand.length) {
          const chosen = inHand.find((a) => a.assignmentId === picked) ?? inHand[0];
          target = { kind: 'order', id: chosen.assignmentId };
        }
      } else {
        setCarrying([]);
      }

      // Fetch first, then swap. Clearing before the fetch rendered the
      // empty state ("Nothing active here") for a beat after every step a
      // rider slid through, and re-mounted the map underneath it.
      if (target?.kind === 'order') {
        const next = await apiService.getAssignmentDetails(target.id);
        setRun(null);
        setAssignment(next);
      } else if (target?.kind === 'run') {
        const next = await apiService.getRunDetail(target.id);
        setAssignment(null);
        setRun(next);
      } else {
        setAssignment(null);
        setRun(null);
      }
      setCurrent(target);
    } catch (error) {
      console.error('Error loading active delivery:', error);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [params.kind, params.id, picked]);

  // On focus, not on mount: a tab stays mounted, so a delivery finished
  // or accepted elsewhere never showed up here until a pull to refresh.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const handleRefresh = () => {
    setRefreshing(true);
    load();
  };

  const handleFailRun = (runId: string, carrying: boolean) => {
    // Two different acts behind one button. Before the first pickup
    // this hands the run to somebody else and nothing has moved. Once
    // the rider has collected, they are holding a stranger's shopping
    // -- the run cannot just be passed on, and the warning should not
    // pretend it can.
    Alert.alert(
      "Can't continue this run?",
      carrying
        ? 'You are already carrying parcels from this run. It will not go to another rider until someone collects them from you, and we will be in touch about that. Only use this if you genuinely cannot continue.'
        : 'This reopens the run for another rider to pick up. Only use this if you genuinely cannot continue (breakdown, emergency, etc).',
      [
        { text: 'Never mind', style: 'cancel' },
        {
          text: "I can't continue",
          style: 'destructive',
          onPress: async () => {
            try {
              const { recoveryNeeded } = await apiService.failRun(runId);
              router.replace('/(delivery)/availability-toggle');
              Alert.alert(
                recoveryNeeded ? 'Someone will be in touch' : 'Run released',
                recoveryNeeded
                  ? 'Hold on to the parcels you collected. We will arrange to take them off you.'
                  : 'The run is back on the board for another rider.'
              );
            } catch (error: any) {
              console.error('Error failing run:', error);
              Alert.alert('Could not update', error?.message || 'Please try again.');
            }
          },
        },
      ]
    );
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container}>
        <ActivityIndicator color={colors.primary} style={{ flex: 1 }} />
      </SafeAreaView>
    );
  }

  let stops: DeliveryStop[] = [];
  let headerTitle = '';
  let headerSubtitle: string | undefined;
  // Only single orders carry a manifest: a run's stops are per-seller
  // and its parcels belong to different buyers, so one combined list
  // under one order number would be actively misleading.
  let reference: string | null | undefined;
  let parcel: Assignment['items'];
  let screenActions: { refreshing: boolean; onRefresh: () => void; dangerActionLabel?: string; onDangerAction?: () => void } = {
    refreshing,
    onRefresh: handleRefresh,
  };

  if (current?.kind === 'order' && assignment) {
    stops = assignmentToStops(assignment, {
      onStatusUpdate: async (status) => {
        await apiService.updateAssignmentStatus(assignment.assignmentId, status);
        await load();
      },
      onGoToPodConfirm: () =>
        router.push({
          pathname: '/(delivery)/pod-scan',
          params: { mode: 'order', assignmentId: assignment.assignmentId, orderId: assignment.orderId },
        }),
      onGoToReportFailure: () =>
        router.push({
          pathname: '/(delivery)/report-failure',
          params: { mode: 'order', assignmentId: assignment.assignmentId, orderId: assignment.orderId },
        }),
    });
    headerTitle = assignment.sellerName || `Order #${assignment.orderId.slice(0, 8)}`;
    // Where they are going now: the shop until the parcel is collected,
    // then the buyer. It said the shop's address all the way to the door.
    const collected = ['PICKED_UP', 'EN_ROUTE_TO_DROPOFF', 'DELIVERED_PENDING_QR', 'COMPLETED'].includes(
      assignment.logisticalStatus ?? ''
    );
    headerSubtitle =
      (collected
        ? assignment.dropoffAddress && `To ${assignment.dropoffAddress}`
        : assignment.pickupAddress && `Pick up at ${assignment.pickupAddress}`) || undefined;
    reference = assignment.orderNumber;
    parcel = assignment.items;
  } else if (current?.kind === 'run' && run?.run_id) {
    const runId = run.run_id;
    stops = runToStops(run, {
      onArrive: async (sellerId) => {
        await apiService.arriveAtStop(runId, sellerId);
        await load();
      },
      onConfirmPickup: async (sellerId) => {
        await apiService.confirmPickupAtStop(runId, sellerId);
        await load();
      },
      onGoToPodConfirm: (orderId) =>
        router.push({ pathname: '/(delivery)/pod-scan', params: { mode: 'run', runId, orderId } }),
      onGoToReportFailure: (orderId) =>
        router.push({ pathname: '/(delivery)/report-failure', params: { runId, orderId } }),
    });
    headerTitle = run.market || 'Run';
    headerSubtitle = run.area ?? undefined;
    screenActions = {
      ...screenActions,
      dangerActionLabel: "I can't continue this run",
      // Whether anything has actually left a shop -- the same test the
      // server applies, so the warning matches what will happen.
      onDangerAction: () =>
        handleFailRun(runId, run.stops.some((stop) => stop.status === 'picked_up')),
    };
  }

  if (stops.length === 0) {
    // Two ways to land here. A target that came back empty means that
    // delivery is over. No target at all means the rider has nothing in
    // hand -- telling them a delivery "may have already been completed"
    // when they never had one answers a question nobody asked.
    const idle = !current;
    return (
      <SafeAreaView style={styles.container} edges={['top']}>
        <EmptyState
          icon={idle ? 'explore' : 'local-shipping'}
          title={idle ? "You're not carrying anything" : 'Nothing active here'}
          subtitle={
            idle
              ? 'Deliveries you accept show up here, with the route and every stop.'
              : 'This delivery may have already been completed, or is no longer available.'
          }
          actionLabel={idle ? 'Find work' : 'Back to dashboard'}
          onAction={() => router.replace('/(delivery)/availability-toggle')}
        />
      </SafeAreaView>
    );
  }

  // Full-bleed map with the sheet overlaying it (not a SafeAreaView -- the
  // map should render edge to edge; @gorhom/bottom-sheet handles its own
  // bottom safe-area inset for the sheet content).
  return (
    <View style={styles.container}>
      <LiveMap stops={stops} bottomInset={0.45} />
      {/* Two single orders at once is allowed, so the tab needs a way
          between them. Only when the tab found the work itself -- a card
          on Find work already said which one it meant. */}
      {carrying.length > 1 && current?.kind === 'order' && (
        <SafeAreaView style={styles.switcherWrap} edges={['top']} pointerEvents="box-none">
          <View style={styles.switcher}>
            {carrying.map((a) => {
              const on = a.assignmentId === current.id;
              return (
                <Pressable
                  key={a.assignmentId}
                  onPress={() => setPicked(a.assignmentId)}
                  style={[styles.switchTab, on && styles.switchTabOn]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}
                >
                  <Text style={[styles.switchText, on && styles.switchTextOn]} numberOfLines={1}>
                    {a.sellerName || a.orderNumber || 'Order'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </SafeAreaView>
      )}
      <ActiveDeliverySheet
        headerTitle={headerTitle}
        headerSubtitle={headerSubtitle}
        stops={stops}
        screenActions={screenActions}
        reference={reference}
        parcel={parcel}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  switcherWrap: { position: 'absolute', top: 0, left: 0, right: 80 },
  switcher: {
    flexDirection: 'row',
    gap: 4,
    margin: 16,
    padding: 4,
    borderRadius: radius + 4,
    backgroundColor: colors.background,
    alignSelf: 'flex-start',
    ...shadow,
  },
  switchTab: { paddingHorizontal: 12, height: 32, borderRadius: radius, justifyContent: 'center', maxWidth: 150 },
  switchTabOn: { backgroundColor: colors.textPrimary },
  switchText: { ...typography.caption, fontWeight: '600', color: colors.textSecondary },
  switchTextOn: { color: '#fff' },
});
