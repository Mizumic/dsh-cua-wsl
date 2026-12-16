import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import {
  HELPER_EXECUTABLE,
  HELPER_MANIFEST,
  helperSourceDirectory,
  inspectHelperSource,
  isWsl,
  parseWindowsPreparation,
  prepareHelperCache,
} from '../lib/helper-cache.js'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

async function writePayload(root, files, { architecture = 'x64', omit = [], corrupt = {} } = {}) {
  const manifestFiles = {}
  for (const [name, bytes] of Object.entries(files)) {
    const path = join(root, ...name.split('/'))
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, bytes)
    manifestFiles[name] = sha256(bytes)
  }
  for (const name of omit) delete manifestFiles[name]
  for (const [name, digest] of Object.entries(corrupt)) manifestFiles[name] = digest
  const manifest = {
    schemaVersion: 1,
    platform: 'windows',
    buildKey: 'test',
    version: '0.0.0-test',
    commit: 'test',
    architecture,
    executable: HELPER_EXECUTABLE,
    sha256: manifestFiles[HELPER_EXECUTABLE],
    signing: 'authenticode',
    files: manifestFiles,
  }
  await writeFile(join(root, HELPER_MANIFEST), JSON.stringify(manifest))
  return manifest
}

async function freshFixture() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-cua-wsl-test-'))
  const sourceDir = join(root, 'payload')
  const cacheBaseDirectory = join(root, 'cache')
  await mkdir(sourceDir, { recursive: true })
  const files = {
    [HELPER_EXECUTABLE]: Buffer.from('fake-windows-helper-executable'),
    'CuaProtocol.dll': Buffer.from('fake-protocol-dll'),
    'zh-Hans/System.CommandLine.resources.dll': Buffer.from('fake-localized-resources'),
    'dsh-cua-windows.exe.config': Buffer.from('<configuration />'),
  }
  const manifest = await writePayload(sourceDir, files)
  return { root, sourceDir, cacheBaseDirectory, files, manifest }
}

test('isWsl mirrors WSL detection facts', () => {
  assert.equal(isWsl({ platform: 'linux', env: { WSL_DISTRO_NAME: 'Ubuntu' }, osRelease: '6.8.0-generic' }), true)
  assert.equal(isWsl({ platform: 'linux', env: { WSL_INTEROP: '/run/WSL/1_interop' }, osRelease: '6.8.0-generic' }), true)
  assert.equal(isWsl({ platform: 'linux', env: {}, osRelease: '6.18.58.1-microsoft-standard-WSL2' }), true)
  assert.equal(isWsl({ platform: 'linux', env: {}, osRelease: '6.8.0-generic' }), false)
  assert.equal(isWsl({ platform: 'win32', env: { WSL_DISTRO_NAME: 'Ubuntu' } }), false)
  assert.equal(isWsl({ platform: 'darwin', env: {}, osRelease: 'microsoft' }), false)
})

test('parseWindowsPreparation validates the PowerShell query result', () => {
  assert.deepEqual(
    parseWindowsPreparation('{"architecture":"x64","cache":"C:\\\\Users\\\\test\\\\AppData\\\\Local\\\\DeepSeekHarness\\\\cua"}'),
    { architecture: 'x64', cache: 'C:\\Users\\test\\AppData\\Local\\DeepSeekHarness\\cua' },
  )
  assert.throws(() => parseWindowsPreparation('not json'), /invalid JSON/u)
  assert.throws(() => parseWindowsPreparation('{"architecture":"riscv","cache":"C:\\\\x"}'), /unsupported architecture/u)
  assert.throws(() => parseWindowsPreparation('{"architecture":"x64","cache":"relative"}'), /non-absolute cache path/u)
})

test('helperSourceDirectory selects the shipped architecture payload', () => {
  assert.equal(helperSourceDirectory('/pkg', 'x64'), '/pkg/native/bin/win-x64')
  assert.equal(helperSourceDirectory('/pkg', 'arm64'), '/pkg/native/bin/win-arm64')
  assert.throws(() => helperSourceDirectory('/pkg', 'ia32'), /unsupported Windows architecture/u)
})

test('inspectHelperSource verifies manifest and lists every payload file', async () => {
  const { root, sourceDir, files, manifest } = await freshFixture()
  try {
    const inspected = await inspectHelperSource(sourceDir, { architecture: 'x64' })
    assert.equal(inspected.digest, manifest.sha256)
    assert.equal(inspected.entries.length, Object.keys(files).length + 1)
    assert.deepEqual(
      inspected.entries.map(entry => entry.name).sort(),
      [
        'CuaProtocol.dll',
        'dsh-cua-windows.exe',
        'dsh-cua-windows.exe.config',
        HELPER_MANIFEST,
        'zh-Hans/System.CommandLine.resources.dll',
      ].sort(),
    )
    await assert.rejects(
      inspectHelperSource(sourceDir, { architecture: 'arm64' }),
      /targets x64, but the Windows host reports arm64/u,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('inspectHelperSource rejects mismatched and missing payload files', async () => {
  const missing = await freshFixture()
  try {
    await rm(join(missing.sourceDir, 'CuaProtocol.dll'), { force: true })
    await assert.rejects(inspectHelperSource(missing.sourceDir), /is incomplete; missing CuaProtocol\.dll/u)
  } finally {
    await rm(missing.root, { recursive: true, force: true })
  }

  const corrupt = await freshFixture()
  try {
    await writePayload(corrupt.sourceDir, corrupt.files, { corrupt: { 'CuaProtocol.dll': '0'.repeat(64) } })
    await assert.rejects(inspectHelperSource(corrupt.sourceDir), /CuaProtocol\.dll does not match cua-helper\.json/u)
  } finally {
    await rm(corrupt.root, { recursive: true, force: true })
  }
})

test('prepareHelperCache copies the whole payload, including nested files, and is idempotent', async () => {
  const { root, sourceDir, cacheBaseDirectory, manifest } = await freshFixture()
  try {
    const first = await prepareHelperCache({ sourceDir, cacheBaseDirectory, architecture: 'x64' })
    const directory = join(cacheBaseDirectory, manifest.sha256)
    assert.equal(first.created, true)
    assert.equal(first.reused, false)
    assert.equal(first.directory, directory)
    assert.equal(first.helperPath, join(directory, HELPER_EXECUTABLE))
    assert.equal(first.fileCount, 5)
    assert.equal(first.architecture, 'x64')
    assert.equal(first.version, '0.0.0-test')
    for (const name of ['CuaProtocol.dll', 'dsh-cua-windows.exe', 'dsh-cua-windows.exe.config', HELPER_MANIFEST, 'zh-Hans/System.CommandLine.resources.dll']) {
      assert.equal(sha256(await readFile(join(directory, ...name.split('/')))), sha256(await readFile(join(sourceDir, ...name.split('/')))))
    }
    assert.equal((await stat(first.helperPath)).mode & 0o777, 0o755)

    const second = await prepareHelperCache({ sourceDir, cacheBaseDirectory, architecture: 'x64' })
    assert.equal(second.created, false)
    assert.equal(second.reused, true)
    assert.deepEqual(second.repaired, [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('prepareHelperCache repairs missing or corrupted cache files and ignores runtime logs', async () => {
  const { root, sourceDir, cacheBaseDirectory, manifest, files } = await freshFixture()
  try {
    const first = await prepareHelperCache({ sourceDir, cacheBaseDirectory, architecture: 'x64' })
    await rm(join(first.directory, 'zh-Hans', 'System.CommandLine.resources.dll'))
    await writeFile(join(first.directory, 'CuaProtocol.dll'), 'corrupted')
    await chmod(first.helperPath, 0o644)
    const log = join(first.directory, 'dsh-cua-windows.log')
    await writeFile(log, 'runtime log\n')

    const repaired = await prepareHelperCache({ sourceDir, cacheBaseDirectory, architecture: 'x64' })
    assert.equal(repaired.created, false)
    assert.equal(repaired.reused, false)
    assert.deepEqual(repaired.repaired.sort(), ['CuaProtocol.dll', 'zh-Hans/System.CommandLine.resources.dll'])
    assert.equal(
      sha256(await readFile(join(first.directory, 'CuaProtocol.dll'))),
      sha256(files['CuaProtocol.dll']),
    )
    assert.equal((await stat(repaired.helperPath)).mode & 0o777, 0o755)
    assert.equal(await readFile(log, 'utf8'), 'runtime log\n')
    assert.equal(repaired.directory, join(cacheBaseDirectory, manifest.sha256))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('a changed helper executable populates a new digest directory and leaves the old one intact', async () => {
  const { root, sourceDir, cacheBaseDirectory } = await freshFixture()
  try {
    const before = await prepareHelperCache({ sourceDir, cacheBaseDirectory, architecture: 'x64' })
    const oldHelper = await readFile(before.helperPath)
    const upgraded = {
      [HELPER_EXECUTABLE]: Buffer.from('fake-windows-helper-executable-v2'),
      'CuaProtocol.dll': Buffer.from('fake-protocol-dll-v2'),
    }
    await rm(sourceDir, { recursive: true, force: true })
    await mkdir(sourceDir, { recursive: true })
    await writePayload(sourceDir, upgraded)
    const after = await prepareHelperCache({ sourceDir, cacheBaseDirectory, architecture: 'x64' })
    assert.notEqual(after.directory, before.directory)
    assert.equal(after.created, true)
    assert.equal(after.fileCount, 3)
    assert.equal(sha256(await readFile(before.helperPath)), sha256(oldHelper))
    assert.equal(sha256(await readFile(after.helperPath)), sha256(upgraded[HELPER_EXECUTABLE]))
    assert.equal(sha256(await readFile(join(after.directory, 'CuaProtocol.dll'))), sha256(upgraded['CuaProtocol.dll']))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('inspectHelperSource rejects payload files that are not listed in the manifest', async () => {
  const { root, sourceDir } = await freshFixture()
  try {
    await writeFile(join(sourceDir, 'unexpected.dll'), 'extra')
    await assert.rejects(
      inspectHelperSource(sourceDir, { architecture: 'x64' }),
      /contains files not listed in cua-helper\.json: unexpected\.dll/u,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('inspectHelperSource rejects symlinked payload entries', async () => {
  const { root, sourceDir, files } = await freshFixture()
  try {
    const target = join(root, 'target.dll')
    await writeFile(target, files['CuaProtocol.dll'])
    await rm(join(sourceDir, 'CuaProtocol.dll'))
    await symlink(target, join(sourceDir, 'CuaProtocol.dll'))
    await assert.rejects(inspectHelperSource(sourceDir, { architecture: 'x64' }), /not a regular file/u)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('prepareHelperCache replaces a symlinked cache file and rejects a symlinked cache directory', async () => {
  const { root, sourceDir, cacheBaseDirectory, files, manifest } = await freshFixture()
  try {
    const first = await prepareHelperCache({ sourceDir, cacheBaseDirectory, architecture: 'x64' })
    const outside = join(root, 'outside.dll')
    await writeFile(outside, files['CuaProtocol.dll'])
    const cachedDll = join(first.directory, 'CuaProtocol.dll')
    await rm(cachedDll)
    await symlink(outside, cachedDll)

    const repaired = await prepareHelperCache({ sourceDir, cacheBaseDirectory, architecture: 'x64' })
    assert.deepEqual(repaired.repaired, ['CuaProtocol.dll'])
    const repairedInfo = await lstat(cachedDll)
    assert.equal(repairedInfo.isSymbolicLink(), false)
    assert.equal(repairedInfo.isFile(), true)
    assert.equal(sha256(await readFile(outside)), sha256(files['CuaProtocol.dll']))

    const otherBase = join(root, 'cache2')
    const elsewhere = join(root, 'elsewhere')
    await mkdir(otherBase, { recursive: true })
    await mkdir(elsewhere, { recursive: true })
    await symlink(elsewhere, join(otherBase, manifest.sha256))
    await assert.rejects(
      prepareHelperCache({ sourceDir, cacheBaseDirectory: otherBase, architecture: 'x64' }),
      /exists but is not a plain directory/u,
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('prepareHelperCache rejects an already aborted signal', async () => {
  const { root, sourceDir, cacheBaseDirectory } = await freshFixture()
  try {
    const controller = new AbortController()
    controller.abort()
    await assert.rejects(
      prepareHelperCache({ sourceDir, cacheBaseDirectory, architecture: 'x64', signal: controller.signal }),
      error => error?.name === 'AbortError',
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
