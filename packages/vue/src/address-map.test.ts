import { defineComponent, h } from 'vue';
import { fireEvent, render, waitFor } from '@testing-library/vue';
import { describe, expect, it, vi } from 'vitest';
import { createFormFlowClient, type FormSchema } from '@formflowjs/core';
import { FormFlow, FormFlowAddressMap, FormFlowField } from './index';
import { field } from './__fixtures__/forms';

const leaflet = vi.hoisted(() => {
  const state = { click: null as null | ((e: unknown) => void) };
  return {
    state,
    map: vi.fn(() => ({
      on: (_ev: string, fn: (e: unknown) => void) => (state.click = fn),
      getPane: () => undefined,
      getZoom: () => 2,
      setView: vi.fn(),
      remove: vi.fn(),
    })),
    tileLayer: vi.fn(() => ({ addTo: vi.fn() })),
    divIcon: vi.fn(() => ({})),
    marker: vi.fn(() => {
      const m = { addTo: () => m, on: vi.fn(), setLatLng: vi.fn(), remove: vi.fn() };
      return m;
    }),
  };
});

const loadLeaflet = vi.fn(async () => ({ default: leaflet }));

const schema: FormSchema = {
  title: 'Map',
  slug: 'map-form',
  fields: [field({ type: 'address', name: 'where', label: 'Where', attributes: { map: true } })],
  settings: {
    submitButtonText: 'Submit',
    showResetButton: false,
    resetButtonText: 'Reset',
    layout: 'single',
    spam: { honeypot: false },
    map: { tileUrl: 'https://t/{z}/{x}/{y}.png', attribution: 'OSM', geocoding: true },
  },
};

describe('address prop getters', () => {
  it('pass a structured value from a custom input through unchanged', async () => {
    let props: any;
    const App = defineComponent({
      setup: () => () =>
        h(FormFlow, { form: schema, options: { client: createFormFlowClient({ baseUrl: '', fetch: vi.fn() as any }) } }, {
          default: () =>
            h(FormFlowField, { name: 'where' }, {
              default: (fld: any) => {
                props = fld;
                return h('pre', { 'data-testid': 'value' }, JSON.stringify(fld.value.value));
              },
            }),
        }),
    });
    const view = render(App);
    props.inputProps.value['onUpdate:value']({ street: '1 Main St', city: 'Springfield' });
    await waitFor(() =>
      expect(JSON.parse(view.getByTestId('value').textContent || 'null')).toEqual({
        street: '1 Main St',
        city: 'Springfield',
      })
    );
    // A stored structured value is handed to the custom input as-is (not ''), like 1.4.0,
    // and a string update replaces it, like 1.4.0.
    expect(props.inputProps.value.value).toEqual({ street: '1 Main St', city: 'Springfield' });
    props.inputProps.value['onUpdate:value']('typed');
    await waitFor(() => expect(JSON.parse(view.getByTestId('value').textContent || 'null')).toBe('typed'));
    // Text still edits only the address text of a pinned value.
    props.inputProps.value['onUpdate:value']({ address: 'a', lat: 1, lng: 2 });
    await waitFor(() => expect(view.getByTestId('value').textContent).toContain('"lat":1'));
    props.inputProps.value['onUpdate:value']('b');
    await waitFor(() =>
      expect(JSON.parse(view.getByTestId('value').textContent || 'null')).toEqual({ address: 'b', lat: 1, lng: 2 })
    );
  });
});

describe('<FormFlowAddressMap>', () => {
  it('loads Leaflet only on click, pins, keeps the text, and geocodes on request', async () => {
    const fetch = vi.fn(async () =>
      new Response(JSON.stringify({ data: [{ label: 'x', lat: 1, lng: 2 }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    ) as unknown as typeof globalThis.fetch;
    const client = createFormFlowClient({ baseUrl: '', fetch });
    const App = defineComponent({
      setup: () => () =>
        h(FormFlow, { form: schema, options: { client } }, {
          default: () => [
            h(FormFlowField, { name: 'where' }, {
              default: (fld: any) => [
                h('input', { 'aria-label': 'address', ...fld.inputProps.value }),
                h('pre', { 'data-testid': 'value' }, JSON.stringify(fld.value.value)),
              ],
            }),
            h(FormFlowAddressMap, { name: 'where', class: 'map', leaflet: loadLeaflet }),
          ],
        }),
    });
    const view = render(App);
    const value = () => JSON.parse(view.getByTestId('value').textContent || 'null');

    await fireEvent.update(view.getByLabelText('address'), '1 Main St');
    expect(leaflet.map).not.toHaveBeenCalled();
    expect(loadLeaflet).not.toHaveBeenCalled();
    expect(view.container.querySelector('.map[data-formflow-address-map]')).not.toBeNull();

    await fireEvent.click(view.getByRole('button', { name: 'Show map' }));
    await waitFor(() => expect(leaflet.map).toHaveBeenCalled());
    leaflet.state.click!({ latlng: { lat: 45.5, lng: -73.6, wrap: () => ({ lat: 45.5, lng: -73.6 }) } });
    await waitFor(() => expect(value()).toEqual({ address: '1 Main St', lat: 45.5, lng: -73.6 }));

    await fireEvent.update(view.getByLabelText('address'), '2 Main St');
    expect(value()).toEqual({ address: '2 Main St', lat: 45.5, lng: -73.6 });

    await fireEvent.click(view.getByRole('button', { name: 'Find on map' }));
    await waitFor(() => expect(value()).toEqual({ address: '2 Main St', lat: 1, lng: 2 }));
    const last = (fetch as any).mock.calls.at(-1);
    expect(String(last[0])).toContain('/forms/map-form/geocode');
    expect(JSON.parse(last[1].body)).toEqual({ query: '2 Main St' });

    await fireEvent.click(view.getByRole('button', { name: 'Remove pin' }));
    expect(value()).toBe('2 Main St');
  });
});
