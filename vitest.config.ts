import { defineConfig } from 'vitest/config';
// The limits only catch what hangs. A busy computer can make a test with hundreds of writes ten times slower.
export default defineConfig({ test: { include: ['tests/**/*.test.ts'], globalSetup: 'tests/template.ts', testTimeout: 120_000, hookTimeout: 120_000 } });
