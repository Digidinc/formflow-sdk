/**
 * The address field's map, built on Leaflet, which the app supplies.
 *
 * The SDK never imports Leaflet itself: the app passes a loader such as
 * `() => import('leaflet')`, so only apps with a map depend on it, bundlers
 * split it out, and it downloads only when `mountAddressMap` runs. Call it only
 * after the visitor asks for the map: that is when tiles start loading from
 * `tileUrl`. Leaflet's stylesheet (`leaflet/dist/leaflet.css`) must be loaded
 * by the app.
 */

import type * as Leaflet from 'leaflet';
import type { LatLng, Marker } from 'leaflet';
import { getAddressLocation, setAddressLocation } from './address';
import { isFormFlowError } from './errors';
import type { FormFlowStore } from './store';
import type { AddressLocation } from './types';

/** Loads Leaflet, e.g. `() => import('leaflet')`. */
export type LeafletLoader = () => Promise<unknown>;

export interface MountAddressMapOptions {
  /** Loads Leaflet on demand, e.g. `() => import('leaflet')`. */
  leaflet: LeafletLoader;
  tileUrl: string;
  /** Attribution HTML required by the tile provider; always shown. */
  attribution: string;
  /** The current pin, if any. */
  location: AddressLocation | null;
  /** Called when the visitor places or drags the pin. */
  onChange(location: AddressLocation): void;
  /** Accessible name of the pin. Default `'Address location'`. */
  pinLabel?: string;
}

export interface AddressMapHandle {
  /** Sync the pin with the value; a pin the map did not set is also brought into view. */
  setLocation(location: AddressLocation | null): void;
  destroy(): void;
}

const PIN_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="40" viewBox="0 0 28 40" aria-hidden="true">' +
  '<path d="M14 0C6.3 0 0 6.3 0 14c0 10.5 14 26 14 26s14-15.5 14-26C28 6.3 21.7 0 14 0z" fill="#2563eb"/>' +
  '<circle cx="14" cy="14" r="5" fill="#fff"/></svg>';

const round = (n: number) => Math.round(n * 1e6) / 1e6;
const same = (a: AddressLocation | null, b: AddressLocation | null) =>
  a === b || (!!a && !!b && a.lat === b.lat && a.lng === b.lng);

/** Render the map into `el`. Resolves once Leaflet has loaded. */
export async function mountAddressMap(
  el: HTMLElement,
  options: MountAddressMapOptions
): Promise<AddressMapHandle> {
  const mod = (await options.leaflet()) as { default?: typeof Leaflet } & typeof Leaflet;
  // ESM builds expose named exports; CommonJS interop puts them on `default`.
  const L = mod.default ?? mod;

  const map = L.map(el, {
    center: options.location ?? [20, 0],
    zoom: options.location ? 16 : 2,
  });
  L.tileLayer(options.tileUrl, { attribution: options.attribution, maxZoom: 19 }).addTo(map);
  const icon = L.divIcon({
    className: 'formflow-map-pin',
    html: PIN_SVG,
    iconSize: [28, 40],
    iconAnchor: [14, 40],
  });

  let marker: Marker | null = null;
  let current: AddressLocation | null = null;
  const emit = (latLng: LatLng) => {
    const wrapped = latLng.wrap();
    current = { lat: round(wrapped.lat), lng: round(wrapped.lng) };
    options.onChange(current);
  };
  const place = (location: AddressLocation | null) => {
    current = location;
    if (!location) {
      marker?.remove();
      marker = null;
    } else if (marker) {
      marker.setLatLng(location);
    } else {
      marker = L.marker(location, {
        draggable: true,
        icon,
        title: options.pinLabel ?? 'Address location',
      }).addTo(map);
      marker.on('dragend', () => marker && emit(marker.getLatLng()));
    }
  };

  map.on('click', (event: { latlng: LatLng }) => {
    place(event.latlng);
    emit(event.latlng);
  });
  place(options.location);

  const pane = map.getPane('mapPane');
  if (pane && typeof getComputedStyle === 'function' && getComputedStyle(pane).position !== 'absolute') {
    console.warn(
      "[FormFlow] Leaflet's CSS is not loaded, so the map will look broken. Import 'leaflet/dist/leaflet.css' in your app."
    );
  }

  return {
    setLocation(location) {
      if (same(location, current)) return;
      place(location);
      if (location) map.setView(location, Math.max(map.getZoom(), 16));
    },
    destroy: () => map.remove(),
  };
}

/** Outcome of {@link findAddressOnMap}; `'stale'` means the text or pin changed meanwhile, so nothing was pinned. */
export type FindAddressResult = 'found' | 'not_found' | 'busy' | 'failed' | 'stale';

/** Parts of a structured address that make up a search, in order. */
const ADDRESS_PARTS = [
  'street',
  'street2',
  'line1',
  'line2',
  'city',
  'state',
  'region',
  'province',
  'postalCode',
  'postcode',
  'zip',
  'country',
];

/** The text to geocode: the string, an object's `address`, or its known address parts. */
function searchText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (!value || typeof value !== 'object') return '';
  const parts = value as Record<string, unknown>;
  if (typeof parts.address === 'string') return parts.address.trim();
  return ADDRESS_PARTS.map((key) => parts[key])
    .filter((part): part is string => typeof part === 'string' && part.trim() !== '')
    .map((part) => part.trim())
    .join(', ');
}

/**
 * "Find on map": geocode the field's current text through the plugin (one
 * request per click; never call it on keystrokes) and pin the first match. A
 * response that arrives after the text changed, or after a newer search
 * started, is ignored (`'stale'`) so it cannot pin the wrong place.
 */
export async function findAddressOnMap(
  store: FormFlowStore,
  name: string
): Promise<FindAddressResult> {
  const query = searchText(store.getState().values[name]);
  if (query.length < 3) return 'not_found';
  const pinAtStart = JSON.stringify(getAddressLocation(store.getState().values[name]));
  const ticket = nextToken(store, name);
  // No newer search and no manual pin action (placement, drag or removal, see
  // setAddressPin) since it started, the same text, and the same pin.
  const current = () => {
    const value = store.getState().values[name];
    return (
      searches.get(store)?.get(name) === ticket &&
      searchText(value) === query &&
      JSON.stringify(getAddressLocation(value)) === pinAtStart
    );
  };
  try {
    const [first] = await store.geocode(query);
    if (!current()) return 'stale';
    if (!first) return 'not_found';
    const latest = store.getState().values[name];
    store.setFieldValue(name, setAddressLocation(latest, { lat: first.lat, lng: first.lng }));
    return 'found';
  } catch (error) {
    if (!current()) return 'stale';
    return isFormFlowError(error) && error.code === 'rate_limited' ? 'busy' : 'failed';
  }
}

/**
 * Per store and field, a counter bumped by every search and every manual pin
 * action, so a search can tell that anything happened since it started.
 */
const searches = new WeakMap<FormFlowStore, Map<string, number>>();

function nextToken(store: FormFlowStore, name: string): number {
  if (!searches.has(store)) searches.set(store, new Map());
  const token = (searches.get(store)!.get(name) ?? 0) + 1;
  searches.get(store)!.set(name, token);
  return token;
}

/**
 * Place, move or (with `null`) remove the pin by hand. Any search still in
 * flight for this field is then ignored, even if the pin ends up where it was.
 */
export function setAddressPin(
  store: FormFlowStore,
  name: string,
  location: AddressLocation | null
): void {
  nextToken(store, name);
  store.setFieldValue(name, setAddressLocation(store.getState().values[name], location));
}
