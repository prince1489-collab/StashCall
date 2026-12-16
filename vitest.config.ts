import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // Edge functions import npm packages the Deno way; tests use a stand-in.
    alias: { 'npm:@anthropic-ai/sdk@1.21.0': fileURLToPath(new URL('./src/test/anthropicStub.ts', import.meta.url)) },
  },
});
