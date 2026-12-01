/**
 * Behaviour checks for the workspace favicon model in client.js. The browser
 * bundle is a module-loader script, so the helpers are extracted from their
 * marked region and evaluated with Node built-ins only; the Remote face is a
 * scripted double, so discovery and fallbacks run without a Host.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'client.js'), 'utf8')
const start = source.indexOf('// #region workspace favicon model')
const end = source.indexOf('// #endregion', start)
assert.ok(start >= 0 && end > start, 'favicon model region markers are present')
const {
  iconRank, iconType, rankIconPaths, joinFilePath, isIconBytes, findWorkspaceIcon,
} = new Function(
  `'use strict'\n${source.slice(start, end)}\n`
  + 'return { iconRank, iconType, rankIconPaths, joinFilePath, isIconBytes, findWorkspaceIcon }',
)()

const bytes = (...values) => Uint8Array.from(values)
const text = value => new TextEncoder().encode(value)
const png = () => bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)
const ico = () => bytes(0, 0, 1, 0, 1, 0, 16, 16)
const gif = () => text('GIF89a').slice()
const webp = () => bytes(...text('RIFF'), 0, 0, 0, 0, ...text('WEBP'))
const svg = (head = '') => text(`${head}<svg xmlns="http://www.w3.org/2000/svg"></svg>`)

// Ranking prefers a real favicon anywhere over a launcher icon or logo, a
// root file over the same name in a subdirectory, and ico over png over svg.
assert.ok(iconRank('favicon.ico') < iconRank('icon.png'), 'favicon beats icon')
assert.ok(iconRank('public/favicon.ico') < iconRank('logo.png'), 'nested favicon beats root logo')
assert.ok(iconRank('favicon.ico') < iconRank('public/favicon.ico'), 'root favicon beats nested favicon')
assert.ok(iconRank('icon.png') < iconRank('logo.png'), 'icon beats logo')
assert.equal(iconRank('docs/favicon.ico'), undefined, 'unknown directories are not candidates')
assert.equal(iconRank('favicon.txt'), undefined, 'unknown extensions are not candidates')
assert.equal(iconRank('README.md'), undefined, 'ordinary files are not candidates')
assert.deepEqual(
  rankIconPaths(['logo.svg', 'public/favicon.png', 'favicon.ico', 'package.json']),
  ['favicon.ico', 'public/favicon.png', 'logo.svg'],
)

assert.equal(iconType('favicon.svg'), 'image/svg+xml')
assert.equal(iconType('FAVICON.PNG'), 'image/png')
assert.equal(iconType('notes.txt'), undefined)

assert.equal(joinFilePath('/a/b', 'public/favicon.ico'), '/a/b/public/favicon.ico')
assert.equal(joinFilePath('/a/b/', 'favicon.ico'), '/a/b/favicon.ico')
assert.equal(joinFilePath('C:\\work\\app', 'public/favicon.svg'), 'C:\\work\\app\\public\\favicon.svg')
assert.equal(joinFilePath('\\\\server\\share', 'favicon.ico'), '\\\\server\\share\\favicon.ico')

assert.ok(isIconBytes(png(), 'image/png'))
assert.ok(isIconBytes(ico(), 'image/x-icon'))
assert.ok(isIconBytes(gif(), 'image/gif'))
assert.ok(isIconBytes(webp(), 'image/webp'))
assert.ok(isIconBytes(svg(), 'image/svg+xml'))
assert.ok(isIconBytes(svg('<?xml version="1.0"?>'), 'image/svg+xml'))
assert.ok(isIconBytes(svg('\uFEFF  <!-- project mark -->'), 'image/svg+xml'))
assert.ok(!isIconBytes(bytes(1, 2, 3, 4), 'image/png'), 'foreign bytes fail the signature')
assert.ok(!isIconBytes(text('<!doctype html><html></html>'), 'image/svg+xml'), 'html is not svg')
assert.ok(!isIconBytes(bytes(1, 2, 3), 'image/png'), 'short bytes fail the signature')

/** Scripted `remote.workspaceFiles` face recording every call. */
function scriptedFace({ listings = {}, reads = {}, stats = {} } = {}) {
  const calls = []
  return {
    calls,
    async list(sessionId, path) {
      calls.push(['list', sessionId, path])
      const entries = listings[path]
      if (entries === undefined) return { ok: false, error: { code: 'workspace-file/outside-workspace' } }
      return { ok: true, value: { path, entries, truncated: false } }
    },
    async stat(sessionId, path) {
      calls.push(['stat', sessionId, path])
      if (stats[path] === undefined) return { ok: false, error: { code: 'workspace-file/not-found' } }
      return { ok: true, value: { absolutePath: path, version: 'v1', bytes: stats[path] } }
    },
    async readBytes(sessionId, path, options, signal) {
      calls.push(['readBytes', sessionId, path, options, signal])
      const result = reads[path]
      if (result === undefined) return { ok: false, error: { code: 'workspace-file/not-found' } }
      return { ok: true, value: { offset: 0, eof: true, absolutePath: path, version: 'v1', ...result } }
    },
  }
}

const root = '/work/app'
const signal = new AbortController().signal
const readOptions = { range: { offset: 0, length: 262144 } }
const file = name => ({ name, type: 'file' })
const directory = name => ({ name, type: 'directory' })

// A root favicon short-circuits subdirectory listing and is returned.
{
  const face = scriptedFace({
    listings: { [root]: [file('package.json'), file('favicon.ico'), directory('public')] },
    reads: { [`${root}/favicon.ico`]: { data: ico() } },
  })
  const icon = await findWorkspaceIcon(face, {
    workspacePath: root, memberSessionIds: ['s1'], authorizerSessionIds: ['s1'], signal,
  })
  assert.equal(icon.relative, 'favicon.ico')
  assert.equal(icon.type, 'image/x-icon')
  assert.equal(face.calls.filter(call => call[0] === 'list').length, 1, 'subdirectories are not listed')
  const read = face.calls.find(call => call[0] === 'readBytes')
  assert.deepEqual(read[3], readOptions)
  assert.equal(read[4], signal)
}

// A corrupt root favicon does not hide a valid nested one.
{
  const face = scriptedFace({
    listings: {
      [root]: [file('favicon.ico'), directory('public')],
      [`${root}/public`]: [file('favicon.png')],
    },
    reads: {
      [`${root}/favicon.ico`]: { data: bytes(1, 2, 3, 4) },
      [`${root}/public/favicon.png`]: { data: png() },
    },
  })
  const icon = await findWorkspaceIcon(face, {
    workspacePath: root, memberSessionIds: ['s1'], authorizerSessionIds: ['s1'], signal,
  })
  assert.equal(icon.relative, 'public/favicon.png')
  assert.ok(
    face.calls.some(call => call[0] === 'list' && call[2] === `${root}/public`),
    'the nested directory is listed after the corrupt root icon',
  )
}

// The accept hook can reject a candidate the browser cannot decode, and the
// next candidate is tried.
{
  const face = scriptedFace({
    listings: { [root]: [file('favicon.ico'), file('favicon.svg')] },
    reads: {
      [`${root}/favicon.ico`]: { data: ico() },
      [`${root}/favicon.svg`]: { data: svg() },
    },
  })
  const seen = []
  const icon = await findWorkspaceIcon(face, {
    workspacePath: root,
    memberSessionIds: ['s1'],
    authorizerSessionIds: ['s1'],
    signal,
    accept: async (candidate) => {
      seen.push(candidate.relative)
      return candidate.relative === 'favicon.svg' ? `url:${candidate.relative}` : undefined
    },
  })
  assert.deepEqual(seen, ['favicon.ico', 'favicon.svg'])
  assert.equal(icon.relative, 'favicon.svg')
  assert.equal(icon.accepted, 'url:favicon.svg')
  assert.equal(await findWorkspaceIcon(face, {
    workspacePath: root,
    memberSessionIds: ['s1'],
    authorizerSessionIds: ['s1'],
    signal,
    accept: async () => undefined,
  }), undefined)
}

// A favicon in public beats a logo at the root.
{
  const face = scriptedFace({
    listings: {
      [root]: [file('logo.png'), directory('public')],
      [`${root}/public`]: [file('favicon.svg')],
    },
    reads: { [`${root}/public/favicon.svg`]: { data: svg() } },
  })
  const icon = await findWorkspaceIcon(face, {
    workspacePath: root, memberSessionIds: ['s1'], authorizerSessionIds: ['s1'], signal,
  })
  assert.equal(icon.relative, 'public/favicon.svg')
  assert.equal(icon.type, 'image/svg+xml')
}

// Bytes that are not the declared image are skipped, and the next candidate wins.
{
  const face = scriptedFace({
    listings: { [root]: [file('favicon.ico'), file('favicon.png')] },
    reads: {
      [`${root}/favicon.ico`]: { data: bytes(1, 2, 3, 4) },
      [`${root}/favicon.png`]: { data: png() },
    },
  })
  const icon = await findWorkspaceIcon(face, {
    workspacePath: root, memberSessionIds: ['s1'], authorizerSessionIds: ['s1'], signal,
  })
  assert.equal(icon.relative, 'favicon.png')
}

// An oversized file (the window did not reach its end) is skipped.
{
  const face = scriptedFace({
    listings: { [root]: [file('favicon.ico'), file('favicon.png')] },
    reads: {
      [`${root}/favicon.ico`]: { data: ico(), eof: false },
      [`${root}/favicon.png`]: { data: png() },
    },
  })
  const icon = await findWorkspaceIcon(face, {
    workspacePath: root, memberSessionIds: ['s1'], authorizerSessionIds: ['s1'], signal,
  })
  assert.equal(icon.relative, 'favicon.png')
}

// Without a member Session, absolute stat probes find the file instead.
{
  const face = scriptedFace({
    stats: { [`${root}/public/favicon.png`]: 2048 },
    reads: { [`${root}/public/favicon.png`]: { data: png() } },
  })
  const icon = await findWorkspaceIcon(face, {
    workspacePath: root, memberSessionIds: [], authorizerSessionIds: ['s9'], signal,
  })
  assert.equal(icon.relative, 'public/favicon.png')
  assert.equal(face.calls.filter(call => call[0] === 'list').length, 0)
  assert.ok(face.calls.some(call => call[0] === 'stat' && call[2] === `${root}/favicon.ico`))
}

// A failed listing falls back to the same probes.
{
  const face = scriptedFace({
    stats: { [`${root}/favicon.ico`]: 1200 },
    reads: { [`${root}/favicon.ico`]: { data: ico() } },
  })
  const icon = await findWorkspaceIcon(face, {
    workspacePath: root, memberSessionIds: ['s1'], authorizerSessionIds: ['s1'], signal,
  })
  assert.equal(icon.relative, 'favicon.ico')
}

// An unusable Session is skipped for the next authorizer.
{
  const calls = []
  const face = {
    async list() { return { ok: false, error: { code: 'workspace-file/outside-workspace' } } },
    async stat(sessionId, path) {
      if (path !== `${root}/favicon.ico`) return { ok: false, error: { code: 'workspace-file/not-found' } }
      return { ok: true, value: { absolutePath: path, version: 'v1' } }
    },
    async readBytes(sessionId, path) {
      calls.push(sessionId)
      if (sessionId === 'cold') return { ok: false, error: { code: 'gateway/lookup-not-found' } }
      return { ok: true, value: { data: ico(), eof: true } }
    },
  }
  const icon = await findWorkspaceIcon(face, {
    workspacePath: root, memberSessionIds: [], authorizerSessionIds: ['cold', 'live'], signal,
  })
  assert.equal(icon.relative, 'favicon.ico')
  assert.deepEqual(calls, ['cold', 'live'])
}

// Without a Remote face or an authorizing Session there is nothing to read.
assert.equal(await findWorkspaceIcon(undefined, {
  workspacePath: root, memberSessionIds: ['s1'], authorizerSessionIds: ['s1'], signal,
}), undefined)
assert.equal(await findWorkspaceIcon(scriptedFace(), {
  workspacePath: root, memberSessionIds: [], authorizerSessionIds: [], signal,
}), undefined)

// An aborted signal stops discovery without reading files.
{
  const face = scriptedFace({ listings: { [root]: [file('favicon.ico')] }, reads: {} })
  const controller = new AbortController()
  controller.abort()
  const icon = await findWorkspaceIcon(face, {
    workspacePath: root, memberSessionIds: ['s1'], authorizerSessionIds: ['s1'], signal: controller.signal,
  })
  assert.equal(icon, undefined)
}

console.log('favicon model: all checks passed')
