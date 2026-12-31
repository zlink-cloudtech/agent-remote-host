/**
 * The rendered hook block executed by real shells with a temp ZDOTDIR /
 * BASH_ENV: a non-interactive shell reads the state file on startup.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { renderHook } from '../src/profile.ts'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-kube-hook-'))
  dirs.push(dir)
  return dir
}

function run(shell: string, args: string[], env: NodeJS.ProcessEnv): string {
  const result = spawnSync(shell, args, { encoding: 'utf8', env: { ...process.env, ...env } })
  expect(result.status, result.stderr).toBe(0)
  return result.stdout.replace(/\n$/, '')
}

describe('zsh .zshenv hook', () => {
  function zshSetup(): { dir: string; state: string } {
    const dir = tempDir()
    const state = join(dir, 'dsh-kube.active')
    writeFileSync(join(dir, '.zshenv'), renderHook({ shell: 'zsh', statePath: state, eol: '\n' }))
    return { dir, state }
  }

  it('exports the state value in a non-interactive zsh', () => {
    const { dir, state } = zshSetup()
    writeFileSync(state, '/a:/b\n')
    expect(run('/bin/zsh', ['-c', 'print -r -- "$KUBECONFIG"'], { ZDOTDIR: dir })).toBe('/a:/b')
  })

  it('unsets its own value when the state file disappears but keeps a user value', () => {
    const { dir, state } = zshSetup()
    writeFileSync(state, '/a\n')
    expect(run('/bin/zsh', ['-c', 'print -r -- "$KUBECONFIG"'], { ZDOTDIR: dir })).toBe('/a')
    rmSync(state)
    expect(run('/bin/zsh', ['-c', 'print -r -- "\${KUBECONFIG-unset}"'], { ZDOTDIR: dir })).toBe('unset')
    expect(run('/bin/zsh', ['-c', 'print -r -- "$KUBECONFIG"'], { ZDOTDIR: dir, KUBECONFIG: '/user' })).toBe('/user')
  })

  it('does not overwrite a child value when the parent already synced the same value', () => {
    const { dir, state } = zshSetup()
    writeFileSync(state, '/a\n')
    const out = run('/bin/zsh', ['-c', 'print -r -- "$KUBECONFIG"'], {
      ZDOTDIR: dir,
      KUBECONFIG: '/user',
      __DSH_KUBE_SYNCED: '/a',
    })
    expect(out).toBe('/user')
  })

  it('updates when the state value differs from the parent synced value', () => {
    const { dir, state } = zshSetup()
    writeFileSync(state, '/c\n')
    const out = run('/bin/zsh', ['-c', 'print -r -- "$KUBECONFIG"'], {
      ZDOTDIR: dir,
      KUBECONFIG: '/a',
      __DSH_KUBE_SYNCED: '/a',
    })
    expect(out).toBe('/c')
  })
})

describe('bash .bashrc hook', () => {
  it('exports the state value when sourced through BASH_ENV', () => {
    const dir = tempDir()
    const state = join(dir, 'dsh-kube.active')
    const bashrc = join(dir, '.bashrc')
    writeFileSync(bashrc, renderHook({ shell: 'bash', statePath: state, eol: '\n' }))
    writeFileSync(state, '/x:/y\n')
    expect(run('/bin/bash', ['-c', 'printf %s "$KUBECONFIG"'], { BASH_ENV: bashrc })).toBe('/x:/y')
  })
})
