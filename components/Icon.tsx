/**
 * The rider app's icons, drawn from the same set as the Markt buyer app
 * (lucide, via lucide-react-native) so the two read as one product.
 *
 * Screens pass the names they always have -- the Material names this app
 * started with -- and this maps each one to its lucide glyph. Keeping the
 * names meant the swap touched every icon and no layout; adding an icon is
 * one line here.
 */
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowRight,
  Bike,
  Building2,
  Camera,
  Car,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsRight,
  CircleCheck,
  Compass,
  Landmark,
  LogOut,
  Mail,
  MapPin,
  MapPinHouse,
  MapPinOff,
  Navigation,
  Package,
  Phone,
  ReceiptText,
  ScanLine,
  Search,
  Star,
  Store,
  Truck,
  User,
  Wallet,
  WifiOff,
  X,
  type LucideIcon,
} from 'lucide-react-native';
import React from 'react';
import type { ColorValue } from 'react-native';

const GLYPHS = {
  'account-balance': Landmark,
  'account-balance-wallet': Wallet,
  'arrow-back': ArrowLeft,
  'arrow-downward': ArrowDown,
  'arrow-upward': ArrowUp,
  'arrow-forward': ArrowRight,
  business: Building2,
  call: Phone,
  check: Check,
  'check-circle': CircleCheck,
  'chevron-right': ChevronRight,
  close: X,
  'delivery-dining': Bike,
  directions: Navigation,
  'directions-car': Car,
  'double-arrow': ChevronsRight,
  'expand-more': ChevronDown,
  explore: Compass,
  'local-shipping': Truck,
  'location-off': MapPinOff,
  logout: LogOut,
  'mail-outline': Mail,
  package: Package,
  person: User,
  'person-pin-circle': MapPinHouse,
  'photo-camera': Camera,
  place: MapPin,
  'qr-code-scanner': ScanLine,
  'receipt-long': ReceiptText,
  search: Search,
  star: Star,
  storefront: Store,
  'two-wheeler': Bike,
  'wifi-off': WifiOff,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof GLYPHS;

export default function Icon({
  name,
  size = 20,
  color,
  strokeWidth = 2,
  fill,
}: {
  name: IconName;
  size?: number;
  color?: ColorValue;
  strokeWidth?: number;
  /** For glyphs that read better solid (a rating star). */
  fill?: string;
}) {
  const Glyph = GLYPHS[name];
  return <Glyph size={size} color={color as string | undefined} strokeWidth={strokeWidth} fill={fill ?? 'none'} />;
}
