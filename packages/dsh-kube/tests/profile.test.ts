/**
 * Profile tests: shell detection, quoting, the managed block's byte-level
 * behavior, the profile read limits and the guarded atomic write.
 *
 * Every test uses a temp home; no test touches the real shell profile.
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  assertExportableFiles,
  findExistingKubeconfigLine,
  inferShell,
  MAX_PROFILE_BYTES,
  readProfileFile,
  removeBlock,
  renderBlock,
  renderExportLine,
  resolveProfile,
  scanBlocks,
  spliceBlock,
  writeProfileAtomic,
} from '../src/profile.ts'
import { KubeError } from '../src/store.ts'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-kube-profile-'))
  dirs.push(dir)
  return dir
}

describe('export line', () => {
  it('quotes a POSIX value with spaces and single quotes', () => {
    expect(renderExportLine(['/a b', "/c'd"], 'zsh')).toBe("export KUBECONFIG='/a b:/c'\\''d'")
  })

  it('quotes fish and PowerShell values', () => {
    expect(renderExportLine(['/a b'], 'fish')).toBe("set -gx KUBECONFIG '/a b'")
    expect(renderExportLine(["/c'd"], 'fish')).toBe("set -gx KUBECONFIG '/c\\'d'")
    expect(renderExportLine(["/c'd"], 'powershell')).toBe("$env:KUBECONFIG = '/c''d'")
  })

  it('rejects a path that cannot be represented', () => {
    expect(() => assertExportableFiles([])).toThrow(KubeError)
    expect(() => assertExportableFiles(['/a\nb'])).toThrow(KubeError)
    expect(() => assertExportableFiles(['/a:b'])).toThrow(KubeError)
  })
})

describe('managed block', () => {
  const blockFor = (clusterId: string): string => renderBlock({
    files: ['/a', '/b'],
    clusterId,
    shell: 'zsh',
    eol: '\n',
  })

  it('appends one block and removes it without touching the rest', () => {
    const original = '# my profile\nexport FOO=1\n'
    const next = spliceBlock(original, blockFor('k-1'), '\n')
    expect(next.startsWith(original)).toBe(true)
    const scan = scanBlocks(next)
    expect(scan.malformed).toBe(false)
    expect(scan.blocks).toHaveLength(1)
    expect(scan.blocks[0]!.clusterId).toBe('k-1')
    expect(scan.blocks[0]!.exportLine).toContain("export KUBECONFIG='/a:/b'")
    expect(removeBlock(next)).toBe(original)
  })

  it('replaces the existing block instead of appending a second one', () => {
    const original = 'export FOO=1\n'
    const first = spliceBlock(original, blockFor('k-1'), '\n')
    const second = spliceBlock(first, blockFor('k-2'), '\n')
    expect(scanBlocks(second).blocks).toHaveLength(1)
    expect(scanBlocks(second).blocks[0]!.clusterId).toBe('k-2')
    expect(removeBlock(second)).toBe(original)
  })

  it('keeps CRLF line endings', () => {
    const original = 'export FOO=1\r\n'
    const block = renderBlock({ files: ['/a'], clusterId: 'k-1', shell: 'bash', eol: '\r\n' })
    const next = spliceBlock(original, block, '\r\n')
    expect(next).toContain('\r\n# >>> dsh-kube')
    expect(removeBlock(next)).toBe(original)
  })

  it('appends after a file without a trailing newline', () => {
    const next = spliceBlock('export FOO=1', blockFor('k-1'), '\n')
    expect(next.startsWith('export FOO=1\n# >>>')).toBe(true)
    expect(removeBlock(next)).toBe('export FOO=1\n')
  })

  it('refuses multiple or malformed blocks', () => {
    const one = spliceBlock('', blockFor('k-1'), '\n')
    expect(scanBlocks(one + one).blocks).toHaveLength(2)
    expect(() => spliceBlock(one + one, blockFor('k-2'), '\n')).toThrow(KubeError)
    const malformed = '# >>> dsh-kube active cluster (v1) >>>\n# cluster: k-1\n'
    expect(scanBlocks(malformed).malformed).toBe(true)
    expect(() => removeBlock(malformed)).toThrow(KubeError)
  })

  it('ignores the managed block when looking for a pre-existing KUBECONFIG', () => {
    const original = 'export FOO=1\nexport KUBECONFIG=/old\n'
    const next = spliceBlock(original, blockFor('k-1'), '\n')
    const scan = scanBlocks(next)
    expect(findExistingKubeconfigLine(next, scan.blocks)).toBe(2)
    expect(findExistingKubeconfigLine(original, [])).toBe(2)
  })

  it('infers the shell from the file name', () => {
    expect(inferShell('/u/.zshrc')).toBe('zsh')
    expect(inferShell('/u/.bashrc')).toBe('bash')
    expect(inferShell('/u/.profile')).toBe('posix')
    expect(inferShell('/u/.config/fish/config.fish')).toBe('fish')
    expect(inferShell('/u/profile.ps1')).toBe('powershell')
  })
})

describe('profile resolution', () => {
  it('uses a configured path and resolves a symlink target', async () => {
    const dir = tempDir()
    const real = join(dir, 'real.zshrc')
    const link = join(dir, 'link.zshrc')
    writeFileSync(real, '# real\n', { mode: 0o640 })
    symlinkSync(real, link)
    const info = await resolveProfile({ configuredPath: link, home: dir, env: {}, platform: 'darwin' })
    expect(info?.path).toBe(link)
    expect(info?.target).toBe(realpathSync(real))
    expect(info?.shell).toBe('zsh')
    expect(info?.exists).toBe(true)
    expect(info?.readable).toBe(true)
    expect(info?.writable).toBe(true)
  })

  it('detects zsh, ZDOTDIR and fish profiles', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, '.zshrc'), '# zsh\n')
    expect((await resolveProfile({ home: dir, env: { SHELL: '/bin/zsh' }, platform: 'darwin' }))?.path).toBe(join(dir, '.zshrc'))

    const zdot = join(dir, 'zdot')
    mkdirSync(zdot)
    writeFileSync(join(zdot, '.zshrc'), '# zdot\n')
    expect((await resolveProfile({ home: dir, env: { SHELL: '/bin/zsh', ZDOTDIR: zdot }, platform: 'darwin' }))?.path).toBe(join(zdot, '.zshrc'))

    const xdg = join(dir, 'xdg')
    mkdirSync(join(xdg, 'fish'), { recursive: true })
    writeFileSync(join(xdg, 'fish', 'config.fish'), '# fish\n')
    expect((await resolveProfile({ home: dir, env: { SHELL: '/usr/bin/fish', XDG_CONFIG_HOME: xdg }, platform: 'darwin' }))?.path).toBe(join(xdg, 'fish', 'config.fish'))
  })

  it('reports a missing configured file and no detection', async () => {
    const dir = tempDir()
    const missing = await resolveProfile({ configuredPath: join(dir, 'missing.zshrc'), home: dir, env: {}, platform: 'darwin' })
    expect(missing?.exists).toBe(false)
    expect(await resolveProfile({ home: dir, env: { SHELL: '/bin/sh' }, platform: 'darwin' })).toBeUndefined()
  })

  it('recognizes PowerShell only as a preview on win32', async () => {
    const dir = tempDir()
    const info = await resolveProfile({ configuredPath: join(dir, 'profile.ps1'), home: dir, env: {}, platform: 'win32' })
    expect(info?.shell).toBe('powershell')
  })
})

describe('profile file', () => {
  it('reads text with a sha256 snapshot and keeps the mode', async () => {
    const dir = tempDir()
    const path = join(dir, '.zshrc')
    writeFileSync(path, '# profile\n', { mode: 0o640 })
    const file = await readProfileFile(path)
    expect(file.text).toBe('# profile\n')
    expect(file.mode).toBe(0o640)
    expect(file.snapshot.path).toBe(path)
    expect(file.snapshot.sha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('rejects non-UTF-8 and oversized files', async () => {
    const dir = tempDir()
    const binary = join(dir, 'binary')
    writeFileSync(binary, Buffer.from([0xff, 0xfe, 0x00]))
    await expect(readProfileFile(binary)).rejects.toMatchObject({ code: 'E_PROFILE_NOT_TEXT' })

    const big = join(dir, 'big')
    writeFileSync(big, Buffer.alloc(MAX_PROFILE_BYTES + 1, 0x61))
    await expect(readProfileFile(big)).rejects.toMatchObject({ code: 'E_PROFILE_TOO_LARGE' })
  })

  it('backs up and writes atomically while preserving the mode', async () => {
    const dir = tempDir()
    const path = join(dir, '.zshrc')
    const backupDir = join(dir, 'backups')
    writeFileSync(path, 'old\n', { mode: 0o640 })
    await writeProfileAtomic({ target: path, text: 'new\n', mode: 0o640, backupDir })
    expect(readFileSync(path, 'utf8')).toBe('new\n')
    expect(statSync(path).mode & 0o777).toBe(0o640)
    const backups = readdirSync(backupDir)
    expect(backups).toHaveLength(1)
    expect(readFileSync(join(backupDir, backups[0]!), 'utf8')).toBe('old\n')
    expect(statSync(join(backupDir, backups[0]!)).mode & 0o777).toBe(0o600)
  })
})
