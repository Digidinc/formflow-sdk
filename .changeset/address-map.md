---
'@formflowjs/core': minor
'@formflowjs/react': minor
'@formflowjs/vue': minor
---

Add the address field's map. `FormFlowAddressMap`, in React and Vue, renders a **Show map** button. Once the visitor clicks it, Leaflet loads and they can place or drag a pin. **Find on map** (when the form has geocoding) and **Remove pin** are also available. The pin is stored in the value as `{ address, lat, lng }`, and text inputs keep editing only the address text. The SDK never imports Leaflet: apps with a map pass a loader (`leaflet={() => import('leaflet')}`), so apps without a map build and run without Leaflet installed, and the map chunk loads only on the first click. Nothing is requested from a tile server until the visitor clicks.

Core adds the `hasAddressMap`, `getAddressText`, `setAddressText`, `getAddressLocation` and `setAddressLocation` helpers. It also adds `client.geocode` and `store.geocode` (the plugin's `POST /forms/:slug/geocode`, the address in the body), `findAddressOnMap`, `mountAddressMap`, the `LeafletLoader`, and the `PublicMapConfig`, `AddressLocation` and `GeocodeResult` types. Client validation of a pin matches the server, and conditions on an address field compare its text when it carries a pin; values without a pin compare exactly as before. "Find on map" searches only address parts and ignores answers that arrive after the text or the pin changed (a manual placement, drag or removal), or after a newer search. On multipart forms a pinned address is sent as JSON, which the plugin decodes, and visibility and step validation use that same object. Unpinned values keep the text released plugins read. In Vue, a structured value set through `inputProps` (for example from a custom address input) is passed through unchanged.

Needs a FormFlow plugin version with the address map; with older plugins, forms have no `settings.map` and the component renders nothing.
