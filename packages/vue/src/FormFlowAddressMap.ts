/**
 * `<FormFlowAddressMap name="where" />` — the map of an address field
 * (`hasAddressMap`): a "Show map" button that, once clicked, loads Leaflet and
 * shows the map where the visitor places or drags a pin, plus "Find on map"
 * (when the form has geocoding) and "Remove pin". The pin is stored in the
 * field value as `lat`/`lng`; keep rendering your own text input for the
 * address itself. Must be used inside `<FormFlow>`.
 *
 * Nothing is requested from the tile server, and Leaflet is not loaded, until
 * the visitor clicks a button. Pass `:leaflet="() => import('leaflet')"`: the
 * SDK never imports Leaflet itself, so apps without a map never need it. Load
 * `leaflet/dist/leaflet.css` in your app. Attributes such as `class` fall
 * through to the wrapper `<div>`; the SDK ships no CSS beyond the map height.
 */

import {
  computed,
  defineComponent,
  h,
  inject,
  nextTick,
  onBeforeUnmount,
  ref,
  watch,
  type PropType,
} from 'vue';
import {
  findAddressOnMap,
  getAddressLocation,
  mountAddressMap,
  setAddressLocation,
  type AddressMapHandle,
  type FindAddressResult,
  type LeafletLoader,
} from '@formflowjs/core';
import { FORM_FLOW_KEY } from './context';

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

export const FormFlowAddressMap = defineComponent({
  name: 'FormFlowAddressMap',
  props: {
    /** The address field's `name`. */
    name: { type: String, required: true },
    /** Loads Leaflet on the first click: `() => import('leaflet')`. */
    leaflet: { type: Function as PropType<LeafletLoader>, required: true },
    /** Override the form's `settings.map.tileUrl`. */
    tileUrl: { type: String, default: undefined },
    /** Override the form's `settings.map.attribution`. */
    attribution: { type: String, default: undefined },
    /** Map height. Default `300` (px). */
    height: { type: [Number, String], default: 300 },
    labels: { type: Object as PropType<Partial<AddressMapLabels>>, default: () => ({}) },
  },
  setup(props) {
    const ctx = inject(FORM_FLOW_KEY, null);
    if (!ctx) {
      throw new Error('[formflow] <FormFlowAddressMap> must be used within a <FormFlow> provider.');
    }
    const { store, state } = ctx;
    const settings = store.schema.settings.map;
    const labels = computed(() => ({ ...DEFAULT_ADDRESS_MAP_LABELS, ...props.labels }));
    const location = computed(() => getAddressLocation(state.value.values[props.name]));
    const active = ref(false);
    const searching = ref(false);
    const status = ref<Exclude<FindAddressResult, 'found' | 'stale'> | null>(null);
    const container = ref<HTMLElement | null>(null);
    let handle: AddressMapHandle | null = null;
    let disposed = false;

    const current = () => store.getState().values[props.name];

    const activate = async () => {
      if (active.value) return;
      active.value = true;
      await nextTick();
      if (!container.value) return;
      let mounted: AddressMapHandle;
      try {
        mounted = await mountAddressMap(container.value, {
          leaflet: props.leaflet,
          tileUrl: props.tileUrl ?? settings?.tileUrl ?? '',
          attribution: props.attribution ?? settings?.attribution ?? '',
          location: getAddressLocation(current()),
          pinLabel: labels.value.pin,
          onChange: (next) => store.setFieldValue(props.name, setAddressLocation(current(), next)),
        });
      } catch (error) {
        // e.g. the optional `leaflet` peer is not installed: fall back to the button.
        console.error('[FormFlow] Could not load the address map:', error);
        active.value = false;
        return;
      }
      if (disposed) return mounted.destroy();
      handle = mounted;
      // The value may have changed (e.g. "Find on map") while Leaflet loaded.
      handle.setLocation(getAddressLocation(current()));
    };

    watch(location, (next) => handle?.setLocation(next));
    onBeforeUnmount(() => {
      disposed = true;
      handle?.destroy();
    });

    const find = async () => {
      void activate();
      searching.value = true;
      status.value = null;
      const result = await findAddressOnMap(store, props.name);
      searching.value = false;
      if (result !== 'found' && result !== 'stale') status.value = result;
    };

    return () => {
      if (!(props.tileUrl ?? settings?.tileUrl)) return null;
      const height = typeof props.height === 'number' ? `${props.height}px` : props.height;
      return h('div', { 'data-formflow-address-map': '' }, [
        active.value
          ? h('div', { ref: container, style: { height } })
          : h('button', { type: 'button', onClick: activate }, labels.value.showMap),
        settings?.geocoding
          ? h('button', { type: 'button', onClick: find, disabled: searching.value }, labels.value.find)
          : null,
        location.value
          ? h(
              'button',
              {
                type: 'button',
                onClick: () => store.setFieldValue(props.name, setAddressLocation(current(), null)),
              },
              labels.value.clear
            )
          : null,
        h('span', { role: 'status', 'aria-live': 'polite' }, status.value ? labels.value[status.value] : ''),
      ]);
    };
  },
});

export default FormFlowAddressMap;
