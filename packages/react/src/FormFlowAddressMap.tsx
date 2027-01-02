'use client';

/**
 * {@link FormFlowAddressMap} — the map of an address field (`hasAddressMap`):
 * a "Show map" button that, once clicked, loads Leaflet and shows the map
 * where the visitor places or drags a pin, plus "Find on map" (when the form
 * has geocoding) and "Remove pin". The pin is stored in the field value as
 * `lat`/`lng`; keep rendering your own text input for the address itself.
 *
 * Nothing is requested from the tile server, and Leaflet is not loaded, until
 * the visitor clicks a button. Pass `leaflet={() => import('leaflet')}`: the
 * SDK never imports Leaflet itself, so apps without a map never need it. Load
 * `leaflet/dist/leaflet.css` in your app. Extra props go on the wrapper
 * `<div>`; the SDK ships no CSS beyond the map height.
 */

import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import {
  findAddressOnMap,
  getAddressLocation,
  mountAddressMap,
  setAddressLocation,
  type AddressMapHandle,
  type FindAddressResult,
  type LeafletLoader,
} from '@formflowjs/core';
import { useFormFlowStoreContext, useStoreState } from './useFormFlowStore';

/** Button and status texts; override to translate. */
export interface AddressMapLabels {
  showMap: string;
  find: string;
  clear: string;
  pin: string;
  not_found: string;
  busy: string;
  failed: string;
}

export const DEFAULT_ADDRESS_MAP_LABELS: AddressMapLabels = {
  showMap: 'Show map',
  find: 'Find on map',
  clear: 'Remove pin',
  pin: 'Address location',
  not_found: 'No match found for this address.',
  busy: 'Please try again in a second.',
  failed: 'The address search failed.',
};

export interface FormFlowAddressMapProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /** The address field's `name`. */
  name: string;
  /** Loads Leaflet on the first click: `() => import('leaflet')`. */
  leaflet: LeafletLoader;
  /** Override the form's `settings.map.tileUrl`. */
  tileUrl?: string;
  /** Override the form's `settings.map.attribution`. */
  attribution?: string;
  /** Map height. Default `300` (px). */
  height?: number | string;
  labels?: Partial<AddressMapLabels>;
}

export function FormFlowAddressMap({
  name,
  leaflet,
  tileUrl,
  attribution,
  height = 300,
  labels: labelOverrides,
  ...rest
}: FormFlowAddressMapProps): ReactNode {
  const store = useFormFlowStoreContext();
  const state = useStoreState(store);
  const labels = { ...DEFAULT_ADDRESS_MAP_LABELS, ...labelOverrides };
  const settings = store.schema.settings.map;
  const tiles = tileUrl ?? settings?.tileUrl ?? '';
  const credit = attribution ?? settings?.attribution ?? '';
  const location = getAddressLocation(state.values[name]);

  const [active, setActive] = useState(false);
  const [searching, setSearching] = useState(false);
  const [status, setStatus] = useState<Exclude<FindAddressResult, 'found' | 'stale'> | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const handle = useRef<AddressMapHandle | null>(null);

  useEffect(() => {
    if (!active || !container.current) return;
    let cancelled = false;
    void mountAddressMap(container.current, {
      leaflet,
      tileUrl: tiles,
      attribution: credit,
      location: getAddressLocation(store.getState().values[name]),
      pinLabel: labels.pin,
      onChange: (next) =>
        store.setFieldValue(name, setAddressLocation(store.getState().values[name], next)),
    }).then((mounted) => {
      if (cancelled) return mounted.destroy();
      handle.current = mounted;
      // The value may have changed (e.g. "Find on map") while Leaflet loaded.
      mounted.setLocation(getAddressLocation(store.getState().values[name]));
    }, (error: unknown) => {
      // e.g. the optional `leaflet` peer is not installed: fall back to the button.
      console.error('[FormFlow] Could not load the address map:', error);
      if (!cancelled) setActive(false);
    });
    return () => {
      cancelled = true;
      handle.current?.destroy();
      handle.current = null;
    };
    // The map is created once per activation; value changes go through setLocation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, tiles, credit, name, store]);

  useEffect(() => {
    handle.current?.setLocation(location);
  }, [location?.lat, location?.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const find = async () => {
    setActive(true);
    setSearching(true);
    setStatus(null);
    const result = await findAddressOnMap(store, name);
    setSearching(false);
    if (result !== 'found' && result !== 'stale') setStatus(result);
  };

  if (!tiles) return null;

  return (
    <div data-formflow-address-map="" {...rest}>
      {active ? (
        <div ref={container} style={{ height }} />
      ) : (
        <button type="button" onClick={() => setActive(true)}>
          {labels.showMap}
        </button>
      )}
      {settings?.geocoding ? (
        <button type="button" onClick={find} disabled={searching}>
          {labels.find}
        </button>
      ) : null}
      {location ? (
        <button
          type="button"
          onClick={() => store.setFieldValue(name, setAddressLocation(state.values[name], null))}
        >
          {labels.clear}
        </button>
      ) : null}
      <span role="status" aria-live="polite">
        {status ? labels[status] : ''}
      </span>
    </div>
  );
}
