/**
 * HostEnv tests: apply/restore semantics for the Host process.env projection.
 */
import { describe, expect, it, vi } from 'vitest'
import { HostEnv } from '../src/host-env.ts'

describe('HostEnv', () => {
  it('sets KUBECONFIG and restores "unset" afterwards', () => {
    const env: NodeJS.ProcessEnv = {}
    const host = new HostEnv(env)
    host.apply('/a:/b')
    expect(env.KUBECONFIG).toBe('/a:/b')
    expect(host.applied).toBe(true)
    host.restore()
    expect('KUBECONFIG' in env).toBe(false)
    expect(host.applied).toBe(false)
  })

  it('restores a pre-existing original value', () => {
    const env: NodeJS.ProcessEnv = { KUBECONFIG: '/original' }
    const host = new HostEnv(env)
    host.apply('/a')
    host.apply('/b')
    expect(env.KUBECONFIG).toBe('/b')
    host.restore()
    expect(env.KUBECONFIG).toBe('/original')
  })

  it('does not overwrite a value changed by someone else', () => {
    const env: NodeJS.ProcessEnv = {}
    const host = new HostEnv(env)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    host.apply('/a')
    env.KUBECONFIG = '/manual'
    host.restore()
    expect(env.KUBECONFIG).toBe('/manual')
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('restore before any apply is a no-op', () => {
    const env: NodeJS.ProcessEnv = { KUBECONFIG: '/original' }
    new HostEnv(env).restore()
    expect(env.KUBECONFIG).toBe('/original')
  })
})
