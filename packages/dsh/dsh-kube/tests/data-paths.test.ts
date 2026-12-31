/**
 * The plugin keeps kube-core's files under $DSH_HOME with the names it has
 * always used, so an upgrade reads the same registry and the installed shell
 * hook keeps reading the same state file.
 */

import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { dshKubeDataPaths } from '../src/data-paths.ts'

describe('dsh-kube data paths', () => {
  const prior = process.env.DSH_HOME
  afterEach(() => {
    if (prior === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prior
  })

  it('resolves every file under DSH_HOME with the historical names', () => {
    const home = join(tmpdir(), 'dsh-kube-paths')
    process.env.DSH_HOME = home
    expect(dshKubeDataPaths()).toEqual({
      store: join(home, 'dsh-kube.json'),
      stateFile: join(home, 'dsh-kube.active'),
      backups: join(home, 'kube-backups'),
      profileBackups: join(home, 'kube-profile-backups'),
    })
  })
})
