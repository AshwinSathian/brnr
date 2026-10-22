// App entry. Imports are evaluated in order (Metro's inlineRequires is off), so the WebCrypto
// polyfill is installed before @brnr/e2ee or @noble/* is first loaded (SPEC §19.1).
import "./src/crypto/e2ee/polyfill";
import "expo-router/entry";
