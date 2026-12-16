// Stands in for the Anthropic SDK that the read-booking function loads from
// npm under Deno. Tests pass their own `ask`, so this is never called.
export default class Anthropic {
  constructor() {
    throw new Error('Anthropic SDK is not used in tests');
  }
}
