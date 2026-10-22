// Side-effect module: imported first by index.js so the WebCrypto polyfill exists before
// @brnr/e2ee or @noble/* is loaded (SPEC §19.1).
import { installCryptoPolyfill } from "./prng";

installCryptoPolyfill();
