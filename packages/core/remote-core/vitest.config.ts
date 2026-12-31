import { defineConfig } from 'vitest/config'

/** Resolve workspace cores to their TypeScript sources (the `source` export condition). */
const conditions = ['source', 'module', 'node', 'development|production']

export default defineConfig({
  resolve: { conditions },
  ssr: { resolve: { conditions } },
  test: {
    include: ['tests/**/*.{spec,test}.ts'],
    pool: 'forks',
  },
})
