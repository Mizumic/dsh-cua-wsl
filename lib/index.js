/** Enable the built-in Windows Computer Use provider from a WSL DSH host. */
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import {
  HELPER_EXECUTABLE,
  helperSourceDirectory,
  isWsl,
  parseWindowsPreparation,
  prepareHelperCache,
} from './helper-cache.js'

export const name = 'dsh-cua-wsl'
export const inject = ['subprocess']

const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_GRACE_MS = 3_000
const MAX_COMMAND_BYTES = 16 * 1024

// Keep in sync with @deepseek-ai/dsh-cua-windows windows-host.ts prepareWsl().
const WINDOWS_PREPARATION_SCRIPT = "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); "
  + "@{ architecture = [Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString().ToLowerInvariant(); "
  + "cache = [IO.Path]::Combine([Environment]::GetFolderPath('LocalApplicationData'), 'DeepSeekHarness', 'cua') } "
  + '| ConvertTo-Json -Compress'

function configuredInteger(value, fallback, name) {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || value <= 0 || value > 2_147_483_647) {
    throw new Error(`dsh-cua-wsl: ${name} must be an integer between 1 and 2147483647`)
  }
  return value
}

/**
 * Resolve @deepseek-ai/dsh-cua-windows through the profile's runtime resolution.
 * The bundle declares it as a peer dependency; app-boot routes that name from
 * linked plugin directories to the installed DSH runtime package.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @returns {string} Absolute package directory.
 */
function locateCuaWindows(ctx) {
  const pluginPackages = ctx.get('pluginPackages')
  if (typeof pluginPackages?.packageOf === 'function') {
    try {
      const located = pluginPackages.packageOf('@deepseek-ai/dsh-cua-windows', import.meta.url)
      if (located?.dir !== undefined) return located.dir
    } catch {
      // Fall back to Node resolution below.
    }
  }
  try {
    return dirname(createRequire(import.meta.url).resolve('@deepseek-ai/dsh-cua-windows/package.json'))
  } catch (error) {
    throw new Error(
      'dsh-cua-wsl: cannot locate the @deepseek-ai/dsh-cua-windows package in the DSH runtime; '
        + 'ensure the package is installed and declared as a peer dependency of dsh-cua-wsl',
      { cause: error },
    )
  }
}

async function runCommand(ctx, argv, { signal, timeoutMs, graceMs }) {
  const timeout = AbortSignal.timeout(timeoutMs)
  const commandSignal = AbortSignal.any([signal, timeout])
  let handle
  try {
    handle = ctx.subprocess.spawn({
      argv,
      cwd: process.cwd(),
      signal: commandSignal,
      graceMs,
      stdio: {
        stdin: 'ignore',
        stdout: { maxBytes: MAX_COMMAND_BYTES },
        stderr: { maxBytes: MAX_COMMAND_BYTES },
      },
    })
  } catch (error) {
    throw new Error(`dsh-cua-wsl: could not start ${argv[0]} from WSL: ${error.message}`, { cause: error })
  }
  let failure
  try {
    const outcome = await handle.done
    const stdout = handle.collected.stdout?.readFrom(0).text.trim() ?? ''
    const stderr = handle.collected.stderr?.readFrom(0).text.trim() ?? ''
    if (outcome.exitCode !== 0 || outcome.signal !== null) {
      const detail = stderr || stdout || 'no diagnostic output'
      const status = outcome.signal ?? String(outcome.exitCode)
      throw new Error(`${argv[0]} exited with ${status}: ${detail}`)
    }
    return stdout
  } catch (error) {
    failure = timeout.aborted && !signal.aborted
      ? new Error(`${argv[0]} did not finish within ${timeoutMs} ms`, { cause: error })
      : error
    throw failure
  } finally {
    try {
      handle.terminate()
      if (!await handle.waitForExit()) {
        throw new Error(`dsh-cua-wsl: ${argv[0]} did not exit after termination`)
      }
    } catch (cleanupError) {
      if (failure) {
        const message = cleanupError instanceof Error ? cleanupError.message : String(cleanupError)
        const original = failure instanceof Error ? failure.message : String(failure)
        throw new Error(`${message} (after: ${original})`, { cause: failure })
      }
      throw cleanupError
    }
  }
}

async function queryWindowsPreparation(ctx, powershellPath, options) {
  let output
  try {
    output = await runCommand(
      ctx,
      [powershellPath, '-NoProfile', '-NonInteractive', '-Command', WINDOWS_PREPARATION_SCRIPT],
      options,
    )
  } catch (error) {
    if (error?.message?.startsWith('dsh-cua-wsl:')) throw error
    throw new Error(
      `dsh-cua-wsl: WSL could not query the Windows host through "${powershellPath}". `
        + 'Check that Windows interoperation is enabled (for example `wsl --status` and /proc/sys/fs/binfmt_misc/WSLInterop) '
        + `and that "${powershellPath}" can run from WSL`,
      { cause: error },
    )
  }
  const prepared = parseWindowsPreparation(output)
  let cacheDirectory
  try {
    cacheDirectory = await runCommand(ctx, ['wslpath', '-u', prepared.cache], options)
  } catch (error) {
    throw new Error(`dsh-cua-wsl: wslpath could not translate the Windows cache directory "${prepared.cache}"`, {
      cause: error,
    })
  }
  if (!cacheDirectory.startsWith('/')) {
    throw new Error(`dsh-cua-wsl: wslpath returned a non-absolute cache directory: ${cacheDirectory}`)
  }
  return { architecture: prepared.architecture, cacheDirectory }
}

/**
 * Prepopulate the Windows CUA helper cache, then publish `cuaWslHelper` for the
 * built-in `cua-windows` provider row to wait on. The provider's own WSL path
 * copies only the executable into this directory and leaves sibling DLLs intact,
 * so seeding the full payload before the provider activates is sufficient.
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {{ windowsPowerShellPath?: string, timeoutMs?: number, graceMs?: number }} [config]
 */
export async function apply(ctx, config = {}) {
  if (!isWsl()) {
    throw new Error('dsh-cua-wsl: this plugin only runs on a WSL Linux Host; keep it disabled on other platforms')
  }
  let powershellPath = 'powershell.exe'
  if (config.windowsPowerShellPath !== undefined) {
    if (typeof config.windowsPowerShellPath !== 'string') {
      throw new Error('dsh-cua-wsl: windowsPowerShellPath must be a string')
    }
    const trimmed = config.windowsPowerShellPath.trim()
    if (trimmed !== '') powershellPath = trimmed
  }
  const timeoutMs = configuredInteger(config.timeoutMs, DEFAULT_TIMEOUT_MS, 'timeoutMs')
  const graceMs = configuredInteger(config.graceMs, DEFAULT_GRACE_MS, 'graceMs')
  const controller = new AbortController()
  ctx.effect(() => () => { controller.abort() }, 'cua-wsl-helper.lifetime')

  const packageRoot = locateCuaWindows(ctx)
  const windows = await queryWindowsPreparation(ctx, powershellPath, {
    signal: controller.signal,
    timeoutMs,
    graceMs,
  })
  const sourceDir = helperSourceDirectory(packageRoot, windows.architecture)
  const prepared = await prepareHelperCache({
    sourceDir,
    cacheBaseDirectory: windows.cacheDirectory,
    architecture: windows.architecture,
    signal: controller.signal,
    executableName: HELPER_EXECUTABLE,
  })
  controller.signal.throwIfAborted()

  const status = prepared.created ? 'created' : prepared.repaired.length > 0 ? 'repaired' : 'reused'
  ctx.logger.info(
    'dsh-cua-wsl: Windows CUA helper cache %s (%d files, helper sha256 %s)',
    status,
    prepared.fileCount,
    prepared.digest,
  )
  ctx.provide('cuaWslHelper', {
    cacheDirectory: prepared.directory,
    helperPath: prepared.helperPath,
    digest: prepared.digest,
    fileCount: prepared.fileCount,
    architecture: prepared.architecture,
    version: prepared.version,
  })
}
