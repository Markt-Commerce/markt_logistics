import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Dimensions, Platform, StyleSheet, View } from 'react-native';
import MapView, { Marker, PROVIDER_GOOGLE, Region } from 'react-native-maps';
import { DeliveryStop } from '../types';
import { colors, tones } from './theme';

const LAST_POSITION_KEY = 'lastKnownPosition';
// Only used before we've ever known a real position on this device (fresh
// install, permission not yet granted) -- not a meaningful default location.
const FALLBACK_REGION: Region = { latitude: 6.5244, longitude: 3.3792, latitudeDelta: 0.05, longitudeDelta: 0.05 };
// Off the shared tokens, so a change to the brand does not leave the map
// pointing at the old orange. Dropoff blue is the one value with no token
// behind it: nothing else in the app needs a second accent, and a pickup
// and a dropoff pin have to be told apart at a glance on a map.
const PICKUP_PIN_COLOR = colors.primary;
const DROPOFF_PIN_COLOR = '#2196F3';
// Browse-only pins (dashboard, not-yet-accepted) get their own colors so
// they read as distinct from the in-progress pickup/dropoff pins above.
const AVAILABLE_ORDER_PIN_COLOR = colors.success;
const AVAILABLE_RUN_PIN_COLOR = tones.attention.text;
const PIN_COLORS: Record<DeliveryStop['kind'], string> = {
  pickup: PICKUP_PIN_COLOR,
  dropoff: DROPOFF_PIN_COLOR,
  'available-order': AVAILABLE_ORDER_PIN_COLOR,
  'available-run': AVAILABLE_RUN_PIN_COLOR,
};

interface LiveMapProps {
  stops: DeliveryStop[];
  /** How much of the screen's height the sheet covers at rest, so the
   *  pins are framed in the part of the map that can be seen. */
  bottomInset?: number;
}

/**
 * Real map (react-native-maps) replacing the earlier schematic
 * RouteMapPreview -- PROVIDER_GOOGLE on Android, native Apple Maps on iOS
 * (no iOS key needed). Shared by active-delivery.tsx (stops for one
 * already-accepted assignment/run) and the dashboard (availability-toggle.tsx,
 * added 2026-09-16), which mixes those in with browse-only
 * 'available-order'/'available-run' pins -- `kind` alone drives pin color
 * and whether a marker is tappable (`onPress`), so the caller decides what
 * goes on the map, this component just renders it. The current-position dot
 * is the native `showsUserLocation` layer; a cached last-known fix (one
 * AsyncStorage key) frames the camera before a fresh GPS lock arrives. No tile caching to build -- the native SDK
 * already does that itself.
 */
type Point = { latitude: number; longitude: number };

export default function LiveMap({ stops, bottomInset = 0.3 }: LiveMapProps) {
  const mapRef = useRef<MapView>(null);
  const [ready, setReady] = useState(false);
  const [rider, setRider] = useState<Point | null>(null);
  // What the camera was last framed on. The camera is framed when the map
  // first has something to show and again whenever the set of pins changes
  // (an order accepted, a stop done) -- never on every GPS tick, which
  // would fight a rider panning around.
  const framedKey = useRef<string | null>(null);

  useEffect(() => {
    let subscription: Location.LocationSubscription | null = null;
    let cancelled = false;

    (async () => {
      try {
        const cached = await AsyncStorage.getItem(LAST_POSITION_KEY);
        if (cached && !cancelled) {
          const { lat, lng } = JSON.parse(cached);
          setRider((current) => current ?? { latitude: lat, longitude: lng });
        }
      } catch (error) {
        console.error('Error reading cached position:', error);
      }

      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted' || cancelled) return;

      // A watch only reports once the device moves far enough or its timer
      // comes round, and a rider standing outside a shop is not moving.
      // Ask for where they are now as well, so the camera is not framed
      // without them.
      const seed = (pos: Location.LocationObject | null) => {
        if (!pos || cancelled) return;
        setRider((current) => current ?? { latitude: pos.coords.latitude, longitude: pos.coords.longitude });
      };
      Location.getLastKnownPositionAsync().then(seed).catch(() => undefined);
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).then(seed).catch(() => undefined);

      subscription = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.Balanced, timeInterval: 10000, distanceInterval: 25 },
        (location) => {
          if (cancelled) return;
          const { latitude, longitude } = location.coords;
          setRider({ latitude, longitude });
          AsyncStorage.setItem(LAST_POSITION_KEY, JSON.stringify({ lat: latitude, lng: longitude })).catch(
            (error) => console.error('Error caching position:', error)
          );
        }
      );
    })();

    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, []);

  const markers = useMemo(() => stops.filter((s): s is DeliveryStop & { coords: { lat: number; lng: number } } => !!s.coords), [stops]);

  // Framing used to hang off `initialRegion`, which a map reads once when
  // it mounts -- before the cached position or the jobs had loaded -- so
  // the camera sat wherever the native default put it (a view of the
  // whole Atlantic on iOS) and the rider had to go and find Ibadan.
  useEffect(() => {
    if (!ready || !mapRef.current) return;
    const points: Point[] = markers.map((m) => ({ latitude: m.coords.lat, longitude: m.coords.lng }));
    if (rider) points.unshift(rider);
    if (!points.length) return;

    const key = `${rider ? 'r' : ''}|${markers.map((m) => m.id).sort().join(',')}`;
    if (key === framedKey.current) return;
    framedKey.current = key;

    if (points.length === 1) {
      mapRef.current.animateToRegion({ ...points[0], latitudeDelta: 0.02, longitudeDelta: 0.02 }, 400);
      return;
    }
    // Leave the sheet's share of the screen free at the bottom, or the
    // pins end up under it.
    const height = Dimensions.get('window').height;
    mapRef.current.fitToCoordinates(points, {
      edgePadding: { top: 120, right: 56, bottom: Math.round(height * bottomInset) + 40, left: 56 },
      animated: true,
    });
  }, [ready, rider, markers, bottomInset]);

  return (
    <View style={StyleSheet.absoluteFill}>
      <MapView
        ref={mapRef}
        style={StyleSheet.absoluteFill}
        provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
        initialRegion={FALLBACK_REGION}
        onMapReady={() => setReady(true)}
        showsUserLocation
        showsMyLocationButton={false}
        showsPointsOfInterests={false}
        toolbarEnabled={false}
      >
        {markers.map((stop) => (
          <Marker
            key={stop.id}
            coordinate={{ latitude: stop.coords.lat, longitude: stop.coords.lng }}
            title={stop.title}
            description={stop.subtitle}
            pinColor={PIN_COLORS[stop.kind]}
            onPress={stop.onPress}
          />
        ))}
      </MapView>
    </View>
  );
}
