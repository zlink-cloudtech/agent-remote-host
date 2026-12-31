/** CLI build: one Node ESM executable; workspace cores stay external dependencies. */
import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/bin.ts'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: true,
})
