---
'@formflowjs/core': minor
'@formflowjs/react': minor
'@formflowjs/vue': minor
---

Add the address field's map. `FormFlowAddressMap`, in React and Vue, renders a **Show map** button. Once the visitor clicks it, Leaflet loads and they can place or drag a pin. **Find on map** (when the form has geocoding) and **Remove pin** are also available. The pin is stored in the value as `{ address, lat, lng }`, and text inputs keep editing only the address text. Leaflet is an optional peer dependency, imported only on demand, so forms without a map stay as light as before. Nothing is requested from a tile server until the visitor clicks.

Core adds the `hasAddressMap`, `getAddressText`, `setAddressText`, `getAddressLocation` and `setAddressLocation` helpers. It also adds `client.geocode` and `store.geocode` (the plugin's `GET /forms/:slug/geocode`), `findAddressOnMap`, `mountAddressMap`, and the `PublicMapConfig`, `AddressLocation` and `GeocodeResult` types. Client validation of a pin matches the server. Multipart submissions now send an address object as JSON instead of `[object Object]`.

Needs a FormFlow plugin version with the address map; with older plugins, forms have no `settings.map` and the component renders nothing.
