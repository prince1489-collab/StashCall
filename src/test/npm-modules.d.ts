// The read-booking function loads the Anthropic SDK the Deno way; the app
// doesn't install it, so its types stay loose here. It is type-checked
// against the real SDK when the function changes.
declare module 'npm:@anthropic-ai/sdk@1.21.0' {
  const Anthropic: any;
  export default Anthropic;
}
