/**
 * Address values with a map pin.
 *
 * An address value is a string, or an object of string parts. With the map on,
 * a pin adds numeric `lat`/`lng`; a plain-text address becomes
 * `{ address, lat, lng }`. Removing the pin restores the plain string. These
 * helpers keep a text input and the map editing the same value.
 */

import type { AddressLocation, FormField } from './types';

/** `true` for an address field whose map is on. */
export function hasAddressMap(field: Pick<FormField, 'type' | 'attributes'>): boolean {
  return field.type === 'address' && field.attributes?.map === true;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Server-parity check of an address object's pin: both keys absent/null, or
 * both finite numbers in range. Returns the server's message or `null`.
 */
export function addressLocationError(value: Record<string, unknown>): string | null {
  const { lat, lng } = value;
  if ((lat === undefined || lat === null) && (lng === undefined || lng === null)) return null;
  return getAddressLocation(value)
    ? null
    : 'Address location must be a valid latitude and longitude';
}

/**
 * Whether an address value carries a pin (`lat` or `lng` set, valid or not).
 * Only such values use the map's object semantics; unpinned values are sent
 * and compared exactly as before the map existed.
 */
export function hasAddressPin(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) return false;
  return (value.lat !== undefined && value.lat !== null) || (value.lng !== undefined && value.lng !== null);
}

/** The pin of an address value, or `null`. */
export function getAddressLocation(value: unknown): AddressLocation | null {
  if (!isRecord(value)) return null;
  const { lat, lng } = value;
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  return { lat, lng };
}

/** The free-text part of an address value (a string, or the object's `address`). */
export function getAddressText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (isRecord(value) && typeof value.address === 'string') return value.address;
  return '';
}

/** Replace the free text, keeping any pin. */
export function setAddressText(value: unknown, text: string): unknown {
  return isRecord(value) ? { ...value, address: text } : text;
}

/** Set or (with `null`) remove the pin, keeping the text. */
export function setAddressLocation(value: unknown, location: AddressLocation | null): unknown {
  if (location) {
    const base = isRecord(value) ? value : { address: typeof value === 'string' ? value : '' };
    return { ...base, lat: location.lat, lng: location.lng };
  }
  if (!isRecord(value)) return value;
  const { lat: _lat, lng: _lng, ...rest } = value;
  const keys = Object.keys(rest);
  return keys.length === 1 && keys[0] === 'address' && typeof rest.address === 'string'
    ? rest.address
    : rest;
}
