/** WebAssembly compiled into the server build (nitro's unwasm). */
declare module "*.wasm?module" {
  const module: WebAssembly.Module;
  export default module;
}
