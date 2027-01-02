import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createFormFlowClient, type FormSchema } from '@formflowjs/core';
import { FormFlowAddressMap, FormFlowField, FormFlowProvider } from './index';
import { field } from './__fixtures__/forms';

const leaflet = vi.hoisted(() => {
  const state = { click: null as null | ((e: unknown) => void), marker: null as null | { latLng: unknown } };
  const api = {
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
    marker: vi.fn((latLng: unknown) => {
      const m = {
        latLng,
        addTo: () => m,
        on: vi.fn(),
        setLatLng: (ll: unknown) => (m.latLng = ll),
        remove: vi.fn(),
      };
      state.marker = m;
      return m;
    }),
  };
  return api;
});

const loadLeaflet = vi.fn(async () => ({ default: leaflet }));

const schema = (geocoding: boolean, map = true): FormSchema => ({
  title: 'Map',
  slug: 'map-form',
  fields: [field({ type: 'address', name: 'where', label: 'Where', attributes: { map } })],
  settings: {
    submitButtonText: 'Submit',
    showResetButton: false,
    resetButtonText: 'Reset',
    layout: 'single',
    spam: { honeypot: false },
    ...(map ? { map: { tileUrl: 'https://t/{z}/{x}/{y}.png', attribution: 'OSM', geocoding } } : {}),
  },
});

function Form({ form, fetch }: { form: FormSchema; fetch?: typeof globalThis.fetch }) {
  return (
    <FormFlowProvider form={form} options={{ client: createFormFlowClient({ baseUrl: '', fetch }) }}>
      <FormFlowField name="where">
        {(f) => (
          <>
            <input aria-label="address" {...f.getInputProps()} />
            <pre data-testid="value">{JSON.stringify(f.value)}</pre>
          </>
        )}
      </FormFlowField>
      <FormFlowAddressMap name="where" className="map" leaflet={loadLeaflet} />
    </FormFlowProvider>
  );
}

const value = () => JSON.parse(screen.getByTestId('value').textContent || 'null');

describe('address prop getters', () => {
  it('hand a stored structured value to a custom input unchanged, like 1.4.0', () => {
    let props: { value: unknown; onChange: (e: unknown) => void } | null = null;
    let set: ((v: unknown) => void) | null = null;
    render(
      <FormFlowProvider form={schema(false)} options={{ client: createFormFlowClient({ baseUrl: '', fetch: vi.fn() as any }) }}>
        <FormFlowField name="where">
          {(f) => {
            props = f.getInputProps() as any;
            set = f.setValue;
            return <pre data-testid="value">{JSON.stringify(f.value)}</pre>;
          }}
        </FormFlowField>
      </FormFlowProvider>
    );
    act(() => set!({ street: '1 Main St', city: 'Springfield' }));
    expect(props!.value).toEqual({ street: '1 Main St', city: 'Springfield' });
    act(() => props!.onChange({ target: { value: 'typed' } }));
    expect(value()).toBe('typed');
  });
});

describe('<FormFlowAddressMap>', () => {
  it('renders nothing for forms without map settings', () => {
    const { container } = render(<Form form={schema(false, false)} />);
    expect(container.querySelector('[data-formflow-address-map]')).toBeNull();
  });

  it('loads nothing until the visitor clicks, then pins on click and keeps the text', async () => {
    render(<Form form={schema(false)} />);
    expect(screen.queryByRole('button', { name: 'Find on map' })).toBeNull();
    fireEvent.change(screen.getByLabelText('address'), { target: { value: '1 Main St' } });
    expect(leaflet.map).not.toHaveBeenCalled();
    expect(leaflet.tileLayer).not.toHaveBeenCalled();
    expect(loadLeaflet).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Show map' }));
    await waitFor(() => expect(leaflet.map).toHaveBeenCalled());
    expect(loadLeaflet).toHaveBeenCalledTimes(1);
    expect(leaflet.tileLayer).toHaveBeenCalledWith(
      'https://t/{z}/{x}/{y}.png',
      expect.objectContaining({ attribution: 'OSM' })
    );

    const latlng = { lat: 45.5, lng: -73.6, wrap: () => ({ lat: 45.5, lng: -73.6 }) };
    leaflet.state.click!({ latlng });
    await waitFor(() => expect(value()).toEqual({ address: '1 Main St', lat: 45.5, lng: -73.6 }));

    // The text input still shows and edits only the text; the pin stays.
    const input = screen.getByLabelText('address') as HTMLInputElement;
    expect(input.value).toBe('1 Main St');
    fireEvent.change(input, { target: { value: '2 Main St' } });
    expect(value()).toEqual({ address: '2 Main St', lat: 45.5, lng: -73.6 });

    fireEvent.click(screen.getByRole('button', { name: 'Remove pin' }));
    expect(value()).toBe('2 Main St');
  });

  it('finds the typed address through the plugin and reports misses', async () => {
    const fetch = vi.fn(async (url: string, init?: RequestInit) =>
      new Response(
        JSON.stringify({ data: String(init?.body ?? '').includes('Nowhere') ? [] : [{ label: 'x', lat: 1, lng: 2 }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    ) as unknown as typeof globalThis.fetch;
    render(<Form form={schema(true)} fetch={fetch} />);
    fireEvent.change(screen.getByLabelText('address'), { target: { value: 'Nowhere' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find on map' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('No match found for this address.'));

    fireEvent.change(screen.getByLabelText('address'), { target: { value: 'Montreal' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find on map' }));
    await waitFor(() => expect(value()).toEqual({ address: 'Montreal', lat: 1, lng: 2 }));
    expect(screen.getByRole('status').textContent).toBe('');
  });
});
