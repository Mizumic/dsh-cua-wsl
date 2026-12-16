/** Windows CUA helper payload caching for WSL hosts. */
import { createHash, randomBytes } from 'node:crypto'
import { chmod, lstat, mkdir, readdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { release } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'

export const HELPER_EXECUTABLE = 'dsh-cua-windows.exe'
export const HELPER_MANIFEST = 'cua-helper.json'

const MANIFEST_SCHEMA_VERSION = 1
const HEX_SHA256 = /^[a-f0-9]{64}$/u
const EXECUTABLE_MODE = 0o755
const FILE_MODE = 0o644

/**
 * Identify a Linux process running under Windows Subsystem for Linux.
 * Mirrors @deepseek-ai/dsh-native-command's public `isWsl()` facts and fallback.
 * @param {{ platform?: string, env?: NodeJS.ProcessEnv, osRelease?: string }} facts
 * @returns {boolean}
 */
export function isWsl(facts = {}) {
  if ((facts.platform ?? process.platform) !== 'linux') return false
  const env = facts.env ?? process.env
  return Boolean(env.WSL_DISTRO_NAME || env.WSL_INTEROP)
    || (facts.osRelease ?? release()).toLowerCase().includes('microsoft')
}

/**
 * Directory of the architecture's helper inside the @deepseek-ai/dsh-cua-windows package.
 * @param {string} packageRoot
 * @param {'x64' | 'arm64'} architecture
 * @returns {string}
 */
export function helperSourceDirectory(packageRoot, architecture) {
  if (architecture !== 'x64' && architecture !== 'arm64') {
    throw new Error(`dsh-cua-wsl: unsupported Windows architecture "${String(architecture)}"`)
  }
  return join(packageRoot, 'native', 'bin', `win-${architecture}`)
}

/**
 * Parse the JSON printed by the Windows preparation PowerShell query.
 * @param {string} stdout
 * @returns {{ architecture: 'x64' | 'arm64', cache: string }}
 */
export function parseWindowsPreparation(stdout) {
  let value
  try {
    value = JSON.parse(stdout.trim())
  } catch (error) {
    throw new Error(`dsh-cua-wsl: Windows preparation query returned invalid JSON: ${stdout.slice(0, 200)}`, { cause: error })
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('dsh-cua-wsl: Windows preparation query returned an unexpected value')
  }
  const { architecture, cache } = value
  if (architecture !== 'x64' && architecture !== 'arm64') {
    throw new Error(`dsh-cua-wsl: Windows preparation query returned unsupported architecture: ${String(architecture)}`)
  }
  if (typeof cache !== 'string' || !(/^[A-Za-z]:[\\/]/u.test(cache) || cache.startsWith('\\\\'))) {
    throw new Error(`dsh-cua-wsl: Windows preparation query returned a non-absolute cache path: ${String(cache)}`)
  }
  return { architecture, cache }
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function toPosixPath(path) {
  return path.split(sep).join('/')
}

async function listPayloadFiles(root, signal) {
  const files = []
  const visit = async (directory) => {
    signal?.throwIfAborted()
    const entries = await readdir(directory, { withFileTypes: true })
    entries.sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      signal?.throwIfAborted()
      const absolute = join(directory, entry.name)
      if (entry.isDirectory()) await visit(absolute)
      else if (entry.isFile()) files.push(toPosixPath(relative(root, absolute)))
      else throw new Error(`dsh-cua-wsl: helper payload entry is not a regular file: ${absolute}`)
    }
  }
  await visit(root)
  return files
}

/**
 * Read the payload manifest and verify every listed file before using it.
 * @param {string} sourceDir
 * @param {{ executableName?: string, architecture?: 'x64' | 'arm64', signal?: AbortSignal }} [options]
 * @returns {Promise<{ manifest: any, entries: Array<{ name: string, digest: string, size: number, bytes: Buffer }>, digest: string, executable: string }>}
 */
export async function inspectHelperSource(sourceDir, { executableName = HELPER_EXECUTABLE, architecture, signal } = {}) {
  signal?.throwIfAborted()
  const manifestPath = join(sourceDir, HELPER_MANIFEST)
  let manifest
  try {
    manifest = JSON.parse(await readFile(manifestPath, { encoding: 'utf8', signal }))
  } catch (error) {
    signal?.throwIfAborted()
    throw new Error(
      `dsh-cua-wsl: cannot read helper manifest ${manifestPath}; ensure @deepseek-ai/dsh-cua-windows ships its native payload`,
      { cause: error },
    )
  }
  if (
    manifest?.schemaVersion !== MANIFEST_SCHEMA_VERSION
    || manifest?.platform !== 'windows'
    || manifest?.executable !== executableName
    || typeof manifest?.sha256 !== 'string'
    || !HEX_SHA256.test(manifest.sha256)
  ) {
    throw new Error(
      `dsh-cua-wsl: helper manifest ${manifestPath} has an unsupported shape: `
        + `expected a Windows schemaVersion ${MANIFEST_SCHEMA_VERSION} payload with ${executableName}`,
    )
  }
  if (architecture !== undefined && manifest.architecture !== architecture) {
    throw new Error(
      `dsh-cua-wsl: helper payload ${sourceDir} targets ${String(manifest.architecture)}, `
        + `but the Windows host reports ${architecture}`,
    )
  }
  if (typeof manifest.files !== 'object' || manifest.files === null || Array.isArray(manifest.files)) {
    throw new Error(`dsh-cua-wsl: helper manifest ${manifestPath} has no file table`)
  }

  let names
  try {
    names = await listPayloadFiles(sourceDir, signal)
  } catch (error) {
    signal?.throwIfAborted()
    throw new Error(`dsh-cua-wsl: cannot list helper payload ${sourceDir}: ${error.message}`, { cause: error })
  }
  const nameSet = new Set(names)
  const expectedNames = new Set([HELPER_MANIFEST, ...Object.keys(manifest.files)])
  const extra = names.filter(name => !expectedNames.has(name))
  if (extra.length > 0) {
    throw new Error(`dsh-cua-wsl: helper payload ${sourceDir} contains files not listed in ${HELPER_MANIFEST}: ${extra.join(', ')}`)
  }
  for (const [name, expected] of Object.entries(manifest.files)) {
    if (typeof expected !== 'string' || !HEX_SHA256.test(expected)) {
      throw new Error(`dsh-cua-wsl: helper manifest entry ${name} has an invalid digest`)
    }
    if (!nameSet.has(name)) {
      throw new Error(`dsh-cua-wsl: helper payload ${sourceDir} is incomplete; missing ${name}`)
    }
  }

  const entries = []
  for (const name of names) {
    signal?.throwIfAborted()
    const path = join(sourceDir, ...name.split('/'))
    const bytes = await readFile(path, { signal })
    const digest = sha256(bytes)
    if (name === executableName && digest !== manifest.sha256) {
      throw new Error(`dsh-cua-wsl: helper executable ${path} does not match the digest in ${HELPER_MANIFEST}`)
    }
    const expected = manifest.files[name]
    if (expected !== undefined && digest !== expected) {
      throw new Error(`dsh-cua-wsl: helper payload file ${name} does not match ${HELPER_MANIFEST}`)
    }
    entries.push({ name, digest, size: bytes.length, bytes })
  }
  if (!nameSet.has(executableName)) {
    throw new Error(`dsh-cua-wsl: helper payload ${sourceDir} does not contain ${executableName}`)
  }
  return { manifest, entries, digest: manifest.sha256, executable: executableName }
}

async function destinationMatches(path, entry, signal) {
  signal?.throwIfAborted()
  let info
  try {
    info = await lstat(path)
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false
    throw error
  }
  if (info.isSymbolicLink() || !info.isFile() || info.size !== entry.size) return false
  const bytes = await readFile(path, { signal })
  return sha256(bytes) === entry.digest
}

async function assertDirectoryInsideRoot(root, directory, signal) {
  signal?.throwIfAborted()
  const rootReal = await realpath(root)
  const directoryReal = await realpath(directory)
  if (directoryReal !== rootReal && !directoryReal.startsWith(rootReal + sep)) {
    throw new Error(`dsh-cua-wsl: refusing to write outside the helper cache directory: ${directory}`)
  }
}

async function writeAtomic(destination, bytes, mode, signal, root) {
  signal?.throwIfAborted()
  await mkdir(dirname(destination), { recursive: true })
  await assertDirectoryInsideRoot(root, dirname(destination), signal)
  const temporary = `${destination}.tmp-${process.pid}-${randomBytes(6).toString('hex')}`
  try {
    signal?.throwIfAborted()
    await writeFile(temporary, bytes, { signal, mode })
    signal?.throwIfAborted()
    await chmod(temporary, mode)
    signal?.throwIfAborted()
    await rename(temporary, destination)
    signal?.throwIfAborted()
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}

async function repairCache({ directory, inspected, signal }) {
  const repaired = []
  for (const entry of inspected.entries) {
    signal?.throwIfAborted()
    const destination = join(directory, ...entry.name.split('/'))
    if (await destinationMatches(destination, entry, signal)) continue
    const mode = entry.name === inspected.executable ? EXECUTABLE_MODE : FILE_MODE
    await writeAtomic(destination, entry.bytes, mode, signal, directory)
    repaired.push(entry.name)
  }
  return repaired
}

/**
 * Prepopulate `<cacheBaseDirectory>/<sha256(executable)>/` with the full helper payload.
 * Existing complete files are reused; missing or mismatched files are replaced
 * atomically. Runtime files created next to the helper (such as its log) are
 * ignored and preserved.
 * @param {{ sourceDir: string, cacheBaseDirectory: string, architecture?: 'x64' | 'arm64', signal?: AbortSignal, executableName?: string }} options
 * @returns {Promise<{ directory: string, helperPath: string, digest: string, fileCount: number, created: boolean, repaired: string[], reused: boolean, version: string, architecture: string }>}
 */
export async function prepareHelperCache({
  sourceDir,
  cacheBaseDirectory,
  architecture,
  signal,
  executableName = HELPER_EXECUTABLE,
}) {
  signal?.throwIfAborted()
  const inspected = await inspectHelperSource(sourceDir, { executableName, architecture, signal })
  const directory = join(cacheBaseDirectory, inspected.digest)
  const helperPath = join(directory, executableName)
  let created = false
  let repaired = []
  let existed = false
  try {
    const info = await lstat(directory)
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error(`dsh-cua-wsl: helper cache path ${directory} exists but is not a plain directory`)
    }
    existed = true
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') {
      if (error?.message?.startsWith('dsh-cua-wsl:')) throw error
      throw new Error(`dsh-cua-wsl: cannot inspect helper cache directory ${directory}: ${error.message}`, { cause: error })
    }
  }

  if (existed) {
    repaired = await repairCache({ directory, inspected, signal })
  } else {
    await mkdir(cacheBaseDirectory, { recursive: true })
    const staging = join(
      cacheBaseDirectory,
      `.staging-${inspected.digest}-${process.pid}-${randomBytes(6).toString('hex')}`,
    )
    try {
      for (const entry of inspected.entries) {
        signal?.throwIfAborted()
        const destination = join(staging, ...entry.name.split('/'))
        await mkdir(dirname(destination), { recursive: true })
        const mode = entry.name === executableName ? EXECUTABLE_MODE : FILE_MODE
        await writeFile(destination, entry.bytes, { signal, mode })
      }
      signal?.throwIfAborted()
      try {
        await rename(staging, directory)
        created = true
      } catch (error) {
        if (error.code === 'EEXIST' || error.code === 'ENOTEMPTY') {
          // Another process published this digest first; verify and repair it below.
        } else if (['EPERM', 'EACCES', 'EXDEV', 'ENOTSUP', 'EINVAL'].includes(error.code)) {
          // Some WSL Windows-drive mounts refuse directory renames; fall back to per-file writes.
        } else {
          throw new Error(`dsh-cua-wsl: cannot publish helper cache directory ${directory}: ${error.message}`, { cause: error })
        }
      }
    } catch (error) {
      if (['ENOSPC', 'EACCES', 'EPERM', 'EROFS'].includes(error?.code)) {
        throw new Error(`dsh-cua-wsl: cannot write helper cache ${directory}: ${error.message}`, { cause: error })
      }
      throw error
    } finally {
      await rm(staging, { recursive: true, force: true }).catch(() => {})
    }
    if (!created) {
      await mkdir(directory, { recursive: true })
      repaired = await repairCache({ directory, inspected, signal })
    }
  }

  signal?.throwIfAborted()
  try {
    const helperInfo = await lstat(helperPath)
    if (helperInfo.isSymbolicLink() || !helperInfo.isFile()) {
      throw new Error(`dsh-cua-wsl: cached helper ${helperPath} is not a regular file`)
    }
    await chmod(helperPath, EXECUTABLE_MODE)
  } catch (error) {
    if (error?.message?.startsWith('dsh-cua-wsl:')) throw error
    throw new Error(`dsh-cua-wsl: cannot make ${helperPath} executable; check the Windows drive mount permissions`, { cause: error })
  }
  signal?.throwIfAborted()
  return {
    directory,
    helperPath,
    digest: inspected.digest,
    fileCount: inspected.entries.length,
    created,
    repaired,
    reused: !created && repaired.length === 0,
    version: inspected.manifest.version,
    architecture: inspected.manifest.architecture,
  }
}
