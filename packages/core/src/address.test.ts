import { describe, expect, it, vi } from 'vitest';
import {
  buildSubmitData,
  createFormFlowClient,
  createFormStore,
  findAddressOnMap,
  getAddressLocation,
  getAddressText,
  hasAddressMap,
  mountAddressMap,
  setAddressLocation,
  setAddressText,
  setAddressPin,
  validateFieldType,
  evaluateConditional,
  partitionFieldsByVisibility,
  type FormSchema,
} from './index';
import { field } from './__fixtures__/forms';
import { buildStepValidationBody, valuesAsSent } from './serialize';

// A tiny fake of the Leaflet API surface mountAddressMap uses.
const leaflet = vi.hoisted(() => {
  const handlers: Record<string, (e: unknown) => void> = {};
  const markers: Array<{ latLng: unknown; removed: boolean; on: (ev: string, fn: () => void) => void; drag?: () => void }> = [];
  const wrap = (ll: { lat: number; lng: number }) => ({ ...ll, wrap: () => ({ lat: ll.lat, lng: ((ll.lng + 540) % 360) - 180 }) });
  const api = {
    handlers,
    markers,
    view: null as unknown,
    map: vi.fn(() => ({
      on: (ev: string, fn: (e: unknown) => void) => (handlers[ev] = fn),
      getPane: () => undefined,
      getZoom: () => 2,
      setView: (ll: unknown) => (api.view = ll),
      remove: vi.fn(),
    })),
    tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
    divIcon: vi.fn(() => ({})),
    marker: vi.fn((latLng: unknown) => {
      const m = {
        latLng,
        removed: false,
        addTo() {
          return m;
        },
        on(_ev: string, fn: () => void) {
          m.drag = fn;
        },
        setLatLng(ll: unknown) {
          m.latLng = ll;
        },
        getLatLng: () => wrap(m.latLng as { lat: number; lng: number }),
        remove() {
          m.removed = true;
        },
        drag: undefined as undefined | (() => void),
      };
      markers.push(m);
      return m;
    }),
    wrap,
  };
  return api;
});

const mapForm: FormSchema = {
  title: 'Map',
  slug: 'map-form',
  fields: [
    field({ type: 'address', name: 'where', label: 'Where', attributes: { map: true } }),
    field({ type: 'file', name: 'doc', label: 'Doc', order: 1 }),
  ],
  settings: {
    submitButtonText: 'Submit',
    showResetButton: false,
    resetButtonText: 'Reset',
    layout: 'single',
    spam: { honeypot: false },
    map: { tileUrl: 'https://t/{z}/{x}/{y}.png', attribution: 'OSM', geocoding: true },
  },
};

describe('address values', () => {
  it('detects map fields', () => {
    expect(hasAddressMap(mapForm.fields[0])).toBe(true);
    expect(hasAddressMap(field({ type: 'address', name: 'a', label: 'A' }))).toBe(false);
    expect(hasAddressMap(field({ type: 'text', name: 'a', label: 'A', attributes: { map: true } }))).toBe(false);
  });

  it('adds and removes a pin without losing the text', () => {
    const pinned = setAddressLocation('1 Main St', { lat: 45.5, lng: -73.6 });
    expect(pinned).toEqual({ address: '1 Main St', lat: 45.5, lng: -73.6 });
    expect(getAddressLocation(pinned)).toEqual({ lat: 45.5, lng: -73.6 });
    expect(getAddressText(pinned)).toBe('1 Main St');
    expect(setAddressText(pinned, '2 Main St')).toEqual({ address: '2 Main St', lat: 45.5, lng: -73.6 });
    expect(setAddressLocation(pinned, null)).toBe('1 Main St');
    expect(setAddressText('x', 'y')).toBe('y');
    // Structured addresses keep their parts.
    expect(setAddressLocation({ street: 'a' }, { lat: 1, lng: 2 })).toEqual({ street: 'a', lat: 1, lng: 2 });
    expect(setAddressLocation({ street: 'a', lat: 1, lng: 2 }, null)).toEqual({ street: 'a' });
    expect(getAddressLocation({ lat: 91, lng: 0 })).toBeNull();
    expect(getAddressLocation('1 Main St')).toBeNull();
  });

  it('validates like the server', () => {
    expect(validateFieldType('address', { address: 'x', lat: 45, lng: 7 })).toBeNull();
    expect(validateFieldType('address', { address: '', lat: 45, lng: 7 })).toBeNull();
    expect(validateFieldType('address', { address: 'x', lat: 95, lng: 7 })).toBe(
      'Address location must be a valid latitude and longitude'
    );
    expect(validateFieldType('address', { address: 'x', lat: 45 })).toBe(
      'Address location must be a valid latitude and longitude'
    );
    expect(validateFieldType('address', { address: '' })).toBe('Address must be a non-empty value');
  });

  it('sends a pinned address as JSON in multipart bodies', () => {
    const file = new File(['x'], 'a.txt', { type: 'text/plain' });
    const data = buildSubmitData(mapForm, { where: { address: 'a', lat: 1, lng: 2 }, doc: file });
    expect(data.isMultipart).toBe(true);
    if (data.isMultipart) {
      expect(data.formData.get('where')).toBe('{"address":"a","lat":1,"lng":2}');
    }
    const plain = buildSubmitData(mapForm, { where: '1 Main St', doc: file });
    if (plain.isMultipart) expect(plain.formData.get('where')).toBe('1 Main St');
  });
});

describe('multipart forms read a pinned address as the object the plugin decodes', () => {
  // A file field makes every submit multipart; `note` shows when the address contains "Main".
  const form: FormSchema = {
    ...mapForm,
    fields: [
      ...mapForm.fields,
      field({
        type: 'text',
        name: 'note',
        label: 'Note',
        order: 2,
        conditional: { field: 'where', operator: 'contains', value: 'Main' },
      }),
    ],
  };
  const pinned = { address: '1 Main St', lat: 1, lng: 2 };

  it('keeps the pinned object for visibility, step validation and the submit', () => {
    const values = { where: pinned, note: 'ring twice', doc: undefined };
    expect(valuesAsSent(form, values).where).toEqual(pinned);
    const step = buildStepValidationBody(form, values, 0);
    expect(step.where).toEqual(pinned);
    expect(step.note).toBe('ring twice');
    const data = buildSubmitData(form, values);
    expect(data.isMultipart).toBe(true);
    if (data.isMultipart) {
      expect(JSON.parse(String(data.formData.get('where')))).toEqual(pinned);
      expect(data.formData.getAll('__formflow.pins')).toEqual(['where']);
      expect(data.formData.get('note')).toBe('ring twice');
    }
  });

  it('keeps the legacy text for unpinned objects, as released plugins read them', () => {
    const legacy = { street: '2 Main St', city: 'Springfield' };
    const values = { where: legacy, note: 'x' };
    expect(valuesAsSent(form, values).where).toBe('[object Object]');
    const step = buildStepValidationBody(form, values, 0);
    expect(step.where).toBe('[object Object]');
    expect('note' in step).toBe(false);
    const data = buildSubmitData(form, values);
    if (data.isMultipart) {
      expect(data.formData.get('where')).toBe('[object Object]');
      expect(data.formData.has('note')).toBe(false);
      expect(data.formData.has('__formflow.pins')).toBe(false);
    }
    // JSON-shaped text typed into the field is plain text: no marker, so the plugin never decodes it.
    const typed = buildSubmitData(form, { where: '{"street":"1 Main St"}', note: 'x' });
    if (typed.isMultipart) {
      expect(typed.formData.get('where')).toBe('{"street":"1 Main St"}');
      expect(typed.formData.has('__formflow.pins')).toBe(false);
    }
  });
});

describe('the pins control key never collides with a real field', () => {
  const pinned = { address: '1 Main St', lat: 1, lng: 2 };
  const text = (name: string, order: number) => field({ type: 'text', name, label: name, order });

  it('is not emitted when an older form has a real field named like it', () => {
    const form: FormSchema = { ...mapForm, fields: [...mapForm.fields, text('__formflow.pins', 2)] };
    const values = { where: pinned, '__formflow.pins': 'a real answer' };
    const data = buildSubmitData(form, values);
    expect(data.isMultipart).toBe(true);
    if (data.isMultipart) {
      expect(data.formData.getAll('__formflow.pins')).toEqual(['a real answer']);
      expect(data.formData.get('where')).toBe(JSON.stringify(pinned));
    }
    // The plugin then keeps the JSON as text, so visibility and step validation see that text.
    expect(valuesAsSent(form, values).where).toBe(JSON.stringify(pinned));
    expect(buildStepValidationBody(form, values, 0).where).toBe(JSON.stringify(pinned));
  });

  it('is not emitted when an older form uses it as the honeypot name', () => {
    const form: FormSchema = {
      ...mapForm,
      settings: { ...mapForm.settings, spam: { honeypot: true, honeypotFieldName: '__formflow.pins' } },
    };
    const data = buildSubmitData(form, { where: pinned });
    expect(data.isMultipart).toBe(true);
    if (data.isMultipart) {
      // Only the (empty) honeypot goes under the key, so the plugin's spam check never trips.
      expect(data.formData.getAll('__formflow.pins')).toEqual(['']);
      expect(data.formData.get('where')).toBe(JSON.stringify(pinned));
    }
    expect(valuesAsSent(form, { where: pinned }).where).toBe(JSON.stringify(pinned));
    // Same when the honeypot is off but the name is still configured (the plugin checks the name).
    const off: FormSchema = {
      ...mapForm,
      settings: { ...mapForm.settings, spam: { honeypot: false, honeypotFieldName: '__formflow.pins' } },
    };
    const offData = buildSubmitData(off, { where: pinned });
    if (offData.isMultipart) expect(offData.formData.has('__formflow.pins')).toBe(false);
  });

  it('is not emitted for a pin on an address field whose map is off', () => {
    const form: FormSchema = {
      ...mapForm,
      fields: [field({ type: 'address', name: 'where', label: 'Where' }), mapForm.fields[1]],
    };
    const data = buildSubmitData(form, { where: pinned });
    if (data.isMultipart) {
      expect(data.formData.has('__formflow.pins')).toBe(false);
      expect(data.formData.get('where')).toBe(JSON.stringify(pinned));
    }
    expect(valuesAsSent(form, { where: pinned }).where).toBe(JSON.stringify(pinned));
  });

  it('keeps a field named like the old marker as an ordinary answer', () => {
    const form: FormSchema = { ...mapForm, fields: [...mapForm.fields, text('_addressPins', 2)] };
    const data = buildSubmitData(form, { where: pinned, _addressPins: 'a real answer' });
    if (data.isMultipart) {
      expect(data.formData.getAll('_addressPins')).toEqual(['a real answer']);
      expect(data.formData.getAll('__formflow.pins')).toEqual(['where']);
    }
  });
});

describe('conditions on unpinned addresses keep the legacy semantics', () => {
  it('compare the raw value exactly as before', () => {
    const rule = (operator: string, value?: string) => ({ field: 'where', operator, value }) as any;
    const legacy = { where: { street: '2 Main St', city: 'Springfield' } };
    expect(evaluateConditional(rule('contains', 'Springfield'), legacy, 'address')).toBe(false);
    expect(evaluateConditional(rule('equals', '[object Object]'), legacy, 'address')).toBe(true);
    expect(evaluateConditional(rule('equals', '[object Object]'), { where: { address: '1 Main St' } }, 'address')).toBe(true);
    expect(
      evaluateConditional(rule('contains', 'Springfield'), { where: { ...legacy.where, lat: 1, lng: 2 } }, 'address')
    ).toBe(true);
  });
});

describe('geocode', () => {
  const okFetch = (body: unknown, status = 200) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

  it('calls the plugin endpoint and unwraps data', async () => {
    const fetch = okFetch({ data: [{ label: 'Montreal', lat: 45.5, lng: -73.6 }] });
    const client = createFormFlowClient({ baseUrl: 'https://cms', fetch });
    await expect(client.geocode!('map-form', 'Montréal QC')).resolves.toEqual([
      { label: 'Montreal', lat: 45.5, lng: -73.6 },
    ]);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://cms/api/formflow/forms/map-form/geocode');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ query: 'Montréal QC' });
  });

  it('pins the first match, and reports busy / not found / failure', async () => {
    const run = async (fetch: ReturnType<typeof okFetch>, value: unknown = '1 Main St') => {
      const store = createFormStore(mapForm, { client: createFormFlowClient({ baseUrl: '', fetch }) });
      store.setFieldValue('where', value);
      return { result: await findAddressOnMap(store, 'where'), value: store.getState().values.where };
    };
    expect(await run(okFetch({ data: [{ label: 'x', lat: 1, lng: 2 }] }))).toEqual({
      result: 'found',
      value: { address: '1 Main St', lat: 1, lng: 2 },
    });
    expect((await run(okFetch({ data: [] }))).result).toBe('not_found');
    expect((await run(okFetch({ error: { status: 429, name: 'TooManyRequestsError', message: 'x' } }, 429))).result).toBe('busy');
    expect((await run(okFetch({ error: { status: 502, message: 'x' } }, 502))).result).toBe('failed');
    const none = okFetch({ data: [] });
    expect((await run(none, 'ab')).result).toBe('not_found');
    expect(none.mock.calls.some(([url]) => String(url).includes('/geocode'))).toBe(false);
  });

  it('searches only the address parts of a structured value', async () => {
    const fetch = okFetch({ data: [] });
    const store = createFormStore(mapForm, { client: createFormFlowClient({ baseUrl: '', fetch }) });
    store.setFieldValue('where', { street: '1 Main St', note: 'ring twice', city: 'Springfield', phone: '555' });
    await findAddressOnMap(store, 'where');
    const geo = fetch.mock.calls.find(([url]) => String(url).includes('/geocode')) as unknown as [string, RequestInit];
    expect(JSON.parse(String(geo[1].body))).toEqual({ query: '1 Main St, Springfield' });
  });

  it('ignores a response that arrives after the text changed or a newer search started', async () => {
    let release: Array<(r: Response) => void> = [];
    const fetch = vi.fn((url: string) =>
      String(url).includes('/geocode')
        ? new Promise<Response>((resolve) => release.push(resolve))
        : Promise.resolve(new Response(null, { status: 204 }))
    );
    const store = createFormStore(mapForm, { client: createFormFlowClient({ baseUrl: '', fetch: fetch as any }) });
    const answer = (lat: number) =>
      new Response(JSON.stringify({ data: [{ label: 'x', lat, lng: lat }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    const settle = () => new Promise((r) => setTimeout(r, 0));

    // Text changes while the search is in flight: the old answer must not pin.
    store.setFieldValue('where', 'Old Street');
    const first = findAddressOnMap(store, 'where');
    await settle();
    store.setFieldValue('where', 'New Street');
    release[0](answer(1));
    expect(await first).toBe('stale');
    expect(store.getState().values.where).toBe('New Street');

    // Two searches for the same text: only the newer one counts, even if it answers first.
    release = [];
    const older = findAddressOnMap(store, 'where');
    await settle();
    const newer = findAddressOnMap(store, 'where');
    await settle();
    release[1](answer(2));
    expect(await newer).toBe('found');
    release[0](answer(3));
    expect(await older).toBe('stale');
    expect(store.getState().values.where).toEqual({ address: 'New Street', lat: 2, lng: 2 });
  });

  it('ignores a late answer after any manual pin action, even one that ends where it started', async () => {
    let release: Array<(r: Response) => void> = [];
    const fetch = vi.fn((url: string) =>
      String(url).includes('/geocode')
        ? new Promise<Response>((resolve) => release.push(resolve))
        : Promise.resolve(new Response(null, { status: 204 }))
    );
    const store = createFormStore(mapForm, { client: createFormFlowClient({ baseUrl: '', fetch: fetch as any }) });
    const answer = () =>
      new Response(JSON.stringify({ data: [{ label: 'x', lat: 9, lng: 9 }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    const settle = () => new Promise((r) => setTimeout(r, 0));

    // Place and then remove a pin during one search: the value is back to plain text.
    store.setFieldValue('where', '1 Main St');
    const search = findAddressOnMap(store, 'where');
    await settle();
    setAddressPin(store, 'where', { lat: 1, lng: 1 });
    setAddressPin(store, 'where', null);
    release[0](answer());
    expect(await search).toBe('stale');
    expect(store.getState().values.where).toBe('1 Main St');

    // Drag away and back to the same spot during a search.
    setAddressPin(store, 'where', { lat: 2, lng: 2 });
    release = [];
    const again = findAddressOnMap(store, 'where');
    await settle();
    setAddressPin(store, 'where', { lat: 3, lng: 3 });
    setAddressPin(store, 'where', { lat: 2, lng: 2 });
    release[0](answer());
    expect(await again).toBe('stale');
    expect(store.getState().values.where).toEqual({ address: '1 Main St', lat: 2, lng: 2 });
  });

  it('ignores a late answer after the pin was placed, dragged or removed by hand', async () => {
    let release: Array<(r: Response) => void> = [];
    const fetch = vi.fn((url: string) =>
      String(url).includes('/geocode')
        ? new Promise<Response>((resolve) => release.push(resolve))
        : Promise.resolve(new Response(null, { status: 204 }))
    );
    const store = createFormStore(mapForm, { client: createFormFlowClient({ baseUrl: '', fetch: fetch as any }) });
    const answer = () =>
      new Response(JSON.stringify({ data: [{ label: 'x', lat: 9, lng: 9 }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    const settle = () => new Promise((r) => setTimeout(r, 0));

    // Manual placement while the search runs.
    store.setFieldValue('where', '1 Main St');
    const placed = findAddressOnMap(store, 'where');
    await settle();
    store.setFieldValue('where', setAddressLocation(store.getState().values.where, { lat: 1, lng: 1 }));
    release[0](answer());
    expect(await placed).toBe('stale');
    expect(store.getState().values.where).toEqual({ address: '1 Main St', lat: 1, lng: 1 });

    // Manual drag of an existing pin.
    release = [];
    const dragged = findAddressOnMap(store, 'where');
    await settle();
    store.setFieldValue('where', setAddressLocation(store.getState().values.where, { lat: 2, lng: 2 }));
    release[0](answer());
    expect(await dragged).toBe('stale');
    expect(store.getState().values.where).toEqual({ address: '1 Main St', lat: 2, lng: 2 });

    // Manual removal.
    release = [];
    const removed = findAddressOnMap(store, 'where');
    await settle();
    store.setFieldValue('where', setAddressLocation(store.getState().values.where, null));
    release[0](answer());
    expect(await removed).toBe('stale');
    expect(store.getState().values.where).toBe('1 Main St');
  });
});

describe('conditions on an address with a pin (server parity)', () => {
  it('compare the text, and a pin alone is not empty', () => {
    const rule = (operator: string, value?: string) => ({ field: 'where', operator, value }) as any;
    const pinned = { where: { address: '1 Main St', lat: 1, lng: 2 } };
    expect(evaluateConditional(rule('contains', 'Main'), pinned, 'address')).toBe(true);
    expect(evaluateConditional(rule('equals', '1 Main St'), pinned, 'address')).toBe(true);
    expect(evaluateConditional(rule('not_equals', '1 Main St'), pinned, 'address')).toBe(false);
    expect(evaluateConditional(rule('is_not_empty'), { where: { address: '', lat: 1, lng: 2 } }, 'address')).toBe(true);
    const form: FormSchema = {
      ...mapForm,
      fields: [mapForm.fields[0], field({ type: 'text', name: 'note', label: 'Note', order: 2, conditional: rule('contains', 'Main') })],
    };
    expect(partitionFieldsByVisibility(form.fields, pinned).visible.map((f) => f.name)).toContain('note');
  });
});

describe('mountAddressMap', () => {
  it('loads Leaflet on demand, places and drags the pin, and syncs outside changes', async () => {
    const onChange = vi.fn();
    const handle = await mountAddressMap({} as HTMLElement, {
      leaflet: async () => ({ default: leaflet }),
      tileUrl: 'https://t/{z}/{x}/{y}.png',
      attribution: 'OSM',
      location: null,
      onChange,
    });
    expect(leaflet.tileLayer).toHaveBeenCalledWith('https://t/{z}/{x}/{y}.png', expect.objectContaining({ attribution: 'OSM' }));
    expect(leaflet.marker).not.toHaveBeenCalled();

    // Click: place the pin; longitude wrapped into range, rounded to 6 decimals.
    leaflet.handlers.click({ latlng: leaflet.wrap({ lat: 45.1234567, lng: 370 }) });
    expect(onChange).toHaveBeenLastCalledWith({ lat: 45.123457, lng: 10 });
    const marker = leaflet.markers[0];

    // Drag.
    marker.latLng = { lat: 1, lng: 2 };
    marker.drag!();
    expect(onChange).toHaveBeenLastCalledWith({ lat: 1, lng: 2 });

    // Value echo from the map: no re-centre. Outside value (e.g. geocode): move + centre.
    handle.setLocation({ lat: 1, lng: 2 });
    expect(leaflet.view).toBeNull();
    handle.setLocation({ lat: 3, lng: 4 });
    expect(marker.latLng).toEqual({ lat: 3, lng: 4 });
    expect(leaflet.view).toEqual({ lat: 3, lng: 4 });
    handle.setLocation(null);
    expect(marker.removed).toBe(true);
  });
});
