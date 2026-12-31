/**
 * The plugin keeps its host store at $DSH_HOME/dsh-ssh.json; ssh-core only
 * receives the path. These cases pin that location (moved here from the
 * former in-package store test when the store moved to ssh-core).
 */

import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { storePath } from '../src/store-path.ts'

describe('DSH_HOME wiring', () => {
  const prior = process.env.DSH_HOME
  afterEach(() => {
    if (prior === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prior
  })

  it('resolves the store under DSH_HOME when configured', () => {
    const dir = join(tmpdir(), 'dsh-home-store')
    process.env.DSH_HOME = dir
    expect(storePath()).toBe(join(dir, 'dsh-ssh.json'))
  })

  it('expands a leading tilde in DSH_HOME', () => {
    process.env.DSH_HOME = '~/dsh-data'
    expect(storePath()).toBe(join(homedir(), 'dsh-data', 'dsh-ssh.json'))
  })

  it('falls back to ~/.dsh when DSH_HOME is unset or blank', () => {
    delete process.env.DSH_HOME
    expect(storePath()).toBe(join(homedir(), '.dsh', 'dsh-ssh.json'))
    process.env.DSH_HOME = '   '
    expect(storePath()).toBe(join(homedir(), '.dsh', 'dsh-ssh.json'))
  })
})
