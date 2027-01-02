/**
 * The address field's map, built on Leaflet (an optional peer dependency).
 *
 * `mountAddressMap` imports Leaflet only when it is called, so bundlers split
 * it out and forms without a map never download it. Call it only after the
 * visitor asks for the map: that is when tiles start loading from `tileUrl`.
 * Leaflet's stylesheet (`leaflet/dist/leaflet.css`) must be loaded by the app.
 */

import type { LatLng, Marker } from 'leaflet';
import { setAddressLocation } from './address';
import { isFormFlowError } from './errors';
import type { FormFlowStore } from './store';
import type { AddressLocation } from './types';

export interface MountAddressMapOptions {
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
  const mod = await import('leaflet');
  // ESM builds expose named exports; CommonJS interop puts them on `default`.
  const L = ((mod as unknown as { default?: typeof mod }).default ?? mod) as typeof mod;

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

/** Outcome of {@link findAddressOnMap}. */
export type FindAddressResult = 'found' | 'not_found' | 'busy' | 'failed';

/**
 * "Find on map": geocode the field's current text through the plugin (one
 * request per click; never call it on keystrokes) and pin the first match.
 */
export async function findAddressOnMap(
  store: FormFlowStore,
  name: string
): Promise<FindAddressResult> {
  const value = store.getState().values[name];
  const query = (
    typeof value === 'string'
      ? value
      : Object.entries((value ?? {}) as Record<string, unknown>)
          .filter(([key, part]) => key !== 'lat' && key !== 'lng' && typeof part === 'string')
          .map(([, part]) => part)
          .join(', ')
  ).trim();
  if (query.length < 3) return 'not_found';
  try {
    const [first] = await store.geocode(query);
    if (!first) return 'not_found';
    const latest = store.getState().values[name];
    store.setFieldValue(name, setAddressLocation(latest, { lat: first.lat, lng: first.lng }));
    return 'found';
  } catch (error) {
    return isFormFlowError(error) && error.code === 'rate_limited' ? 'busy' : 'failed';
  }
}
