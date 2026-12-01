/**
 * Workspace identity and status for the left sidebar: each workspace folder
 * glyph rolls up the state of its sessions — red for a pending user decision,
 * pulsing amber while any session (or one of its direct subagents) is working,
 * and green while a finished session's completion is still unread. When the
 * workspace directory holds a favicon, that image replaces the folder glyph
 * and the status becomes a ring around it.
 *
 * The layer reads the shipped Session and Workspace snapshots through the
 * standard slot hooks, and reads favicon candidates through the Workspace file
 * service. It adds no session data of its own. Two switches in Settings →
 * General turn the colors and the favicons off.
 */
window.__ModuleLoader__.load({
  id: 'dsh-workspace-status',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'workspaceStatus'

    const en = {
      'settings.title': 'Workspace Status',
      'settings.description': 'Red while a session waits for you, pulsing amber while work runs, green until a finished session is read. A project favicon replaces the folder glyph.',
      'settings.toggle': 'Show status colors',
      'settings.icons': 'Show project favicons',
    }
    const zh = {
      'settings.title': '工作区状态',
      'settings.description': '会话等待操作时显示红色，运行中显示琥珀色脉冲，完成后未读显示绿色。项目图标会替换文件夹图标。',
      'settings.toggle': '显示状态颜色',
      'settings.icons': '显示项目图标',
    }

    // #region workspace tone model
    /** Group key of the bucket for Sessions outside every Workspace. */
    const UNGROUPED_KEY = ''
    /** Higher wins when one Workspace holds Sessions in several states. */
    const TONE_RANK = { done: 1, busy: 2, attention: 3 }
    /** Pending interactions that wait on a person; others are background work. */
    const USER_ATTENTION_KINDS = new Set(['approval', 'plan-review', 'question'])

    /**
     * Count running direct subagent children per parent: Host-listed child
     * rows plus the loaded subagent catalog, deduplicated by child id.
     * @param list - Session list snapshot.
     * @param statuses - unified Session UI status by Session.
     * @returns running child count by parent Session id.
     */
    function runningSubagentCounts(list, statuses) {
      const children = new Map()
      const mark = (parentId, childId) => {
        let set = children.get(parentId)
        if (set === undefined) {
          set = new Set()
          children.set(parentId, set)
        }
        set.add(childId)
      }
      for (const row of Object.values(list.byId ?? {})) {
        if (row === undefined || row.origin !== 'subagent' || row.parentId === undefined) continue
        if ((statuses.get(row.id)?.running ?? row.running) === true) mark(row.parentId, row.id)
      }
      for (const [parentId, projection] of Object.entries(list.projectionsBySession ?? {})) {
        const catalog = projection?.values?.subagentCatalog
        if (!Array.isArray(catalog)) continue
        for (const entry of catalog) {
          if (entry.mode === 'external') continue
          if ((statuses.get(entry.id)?.running ?? list.byId?.[entry.id]?.running) === true) mark(parentId, entry.id)
        }
      }
      const counts = new Map()
      for (const [parentId, set] of children) counts.set(parentId, set.size)
      return counts
    }

    /**
     * Busiest tone per Workspace key (the ungrouped bucket uses `''`).
     * Archived, blank, and subagent Sessions do not speak for a Workspace;
     * subagent work reaches its parent through the running child count.
     * @param workspaces - Workspace snapshot with `items` and `archivedSessionIds`.
     * @param list - Session list snapshot.
     * @param statuses - unified Session UI status by Session.
     * @returns tone by Workspace key, omitted where the folder stays default.
     */
    function workspaceTones(workspaces, list, statuses) {
      const tones = new Map()
      const archived = new Set(workspaces?.archivedSessionIds ?? [])
      const counts = runningSubagentCounts(list, statuses)
      const membership = new Set()
      const consider = (key, sessionId) => {
        if (archived.has(sessionId)) return
        const row = list.byId?.[sessionId]
        if (row === undefined || row.blank === true || row.origin === 'subagent') return
        const status = statuses.get(sessionId)
        const pending = status?.pendingInteraction
        const attention = pending !== undefined && USER_ATTENTION_KINDS.has(pending.kind)
        const running = status?.running ?? row.running
        const busy = running === true || (counts.get(sessionId) ?? 0) > 0
        const tone = attention
          ? 'attention'
          : busy ? 'busy'
            : status?.completionUnread === true ? 'done' : undefined
        if (tone === undefined) return
        const previous = tones.get(key)
        if (previous === undefined || TONE_RANK[tone] > TONE_RANK[previous]) tones.set(key, tone)
      }
      for (const workspace of workspaces?.items ?? []) {
        for (const sessionId of workspace.sessionIds ?? []) {
          membership.add(sessionId)
          consider(String(workspace.workspaceId), sessionId)
        }
      }
      for (const sessionId of list.ids ?? []) {
        if (membership.has(sessionId)) continue
        consider(UNGROUPED_KEY, sessionId)
      }
      return tones
    }
    // #endregion

    // #region workspace favicon model
    /** Largest icon accepted from disk; a bigger file is skipped rather than truncated. */
    const ICON_MAX_BYTES = 262144
    /** Renderable icon media types by file extension. */
    const ICON_TYPES = {
      ico: 'image/x-icon',
      png: 'image/png',
      svg: 'image/svg+xml',
      webp: 'image/webp',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      gif: 'image/gif',
    }
    /** Extension preference inside one name and directory. */
    const ICON_EXT_RANK = { ico: 0, png: 1, svg: 2, webp: 3, jpg: 4, jpeg: 5, gif: 6 }
    /** Name preference: a real favicon beats a launcher icon or a logo. */
    const ICON_BASE_RANK = { favicon: 0, 'apple-touch-icon': 1, icon: 2, logo: 3 }
    /** Directory preference relative to the workspace root. */
    const ICON_DIR_RANK = { '': 0, public: 1, static: 2, app: 3, src: 4, assets: 5, www: 6 }
    /** Directories inspected when the root holds no favicon. */
    const ICON_DIRS = ['public', 'static', 'app', 'src', 'assets', 'www']
    /** Paths probed in rank order when the workspace has no Session to list directories with. */
    const ICON_PROBES = [
      'favicon.ico', 'favicon.png', 'favicon.svg',
      'public/favicon.ico', 'public/favicon.png', 'public/favicon.svg',
      'apple-touch-icon.png',
      'icon.png', 'icon.svg',
      'logo.png', 'logo.svg',
    ]
    /** Candidate files read before one workspace gives up. */
    const ICON_ATTEMPTS = 6
    /** Existing probe candidates collected per workspace. */
    const ICON_PROBE_HITS = 3
    /** Remote authorizers tried per read; a cold or vanished Session is skipped. */
    const ICON_AUTHORIZERS = 3
    /** Failures that say the path is gone or unusable, not that the Session is. */
    const ICON_MISSING_CODES = new Set(['workspace-file/not-found', 'workspace-file/not-regular-file'])

    /**
     * Split one candidate into directory, base name, and extension.
     * @param relative - POSIX-style path relative to the workspace root.
     * @returns the lower-cased parts, or undefined when the name has no extension.
     */
    function iconParts(relative) {
      if (typeof relative !== 'string') return undefined
      const slash = relative.lastIndexOf('/')
      const name = relative.slice(slash + 1)
      const dot = name.lastIndexOf('.')
      if (dot <= 0) return undefined
      return {
        dir: (slash === -1 ? '' : relative.slice(0, slash)).toLowerCase(),
        base: name.slice(0, dot).toLowerCase(),
        ext: name.slice(dot + 1).toLowerCase(),
      }
    }

    /**
     * Rank one relative icon path; lower wins.
     * @param relative - POSIX-style path relative to the workspace root.
     * @returns the rank, or undefined when the path is not an icon candidate.
     */
    function iconRank(relative) {
      const parts = iconParts(relative)
      if (parts === undefined) return undefined
      const base = ICON_BASE_RANK[parts.base]
      const dir = ICON_DIR_RANK[parts.dir]
      const ext = ICON_EXT_RANK[parts.ext]
      if (base === undefined || dir === undefined || ext === undefined) return undefined
      return (base * 10 + dir) * 10 + ext
    }

    /**
     * @param relative - POSIX-style path relative to the workspace root.
     * @returns its media type, or undefined when the extension is not renderable.
     */
    function iconType(relative) {
      const parts = iconParts(relative)
      return parts === undefined ? undefined : ICON_TYPES[parts.ext]
    }

    /**
     * Keep only candidates and order them best-first.
     * @param paths - candidate paths.
     * @returns the ranked paths.
     */
    function rankIconPaths(paths) {
      const ranked = []
      for (const path of paths) {
        const rank = iconRank(path)
        if (rank !== undefined) ranked.push({ path, rank })
      }
      return ranked.sort((left, right) => left.rank - right.rank).map(entry => entry.path)
    }

    /**
     * Join a workspace root and a POSIX-style relative path in the root's own
     * separator style, so Windows workspaces keep backslashes.
     * @param root - absolute workspace directory.
     * @param relative - path using `/` separators.
     * @returns the absolute file path.
     */
    function joinFilePath(root, relative) {
      const separator = root.includes('\\') && !root.includes('/') ? '\\' : '/'
      return root.replace(/[\\/]+$/, '') + separator + relative.split('/').join(separator)
    }

    /** @returns the first `count` bytes as one character each. */
    function bytePrefix(bytes, count) {
      let text = ''
      const end = Math.min(bytes.length, count)
      for (let index = 0; index < end; index += 1) text += String.fromCharCode(bytes[index])
      return text
    }

    /**
     * Check the file signature a browser needs before it can decode the image.
     * @param data - the bytes read from disk.
     * @param type - media type from the file extension.
     * @returns whether the signature matches that type.
     */
    function isIconBytes(data, type) {
      if (!(data instanceof Uint8Array) || data.length < 4) return false
      switch (type) {
        case 'image/png':
          return data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47
        case 'image/jpeg':
          return data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff
        case 'image/gif':
          return bytePrefix(data, 6) === 'GIF87a' || bytePrefix(data, 6) === 'GIF89a'
        case 'image/webp':
          return bytePrefix(data, 4) === 'RIFF' && bytePrefix(data.slice(8, 12), 4) === 'WEBP'
        case 'image/x-icon':
          return data[0] === 0 && data[1] === 0 && data[2] === 1 && data[3] === 0
        case 'image/svg+xml': {
          let head = bytePrefix(data, 4096)
          // A UTF-8 BOM arrives as its three bytes, not as one UTF-16 char.
          if (head.startsWith('\u00ef\u00bb\u00bf')) head = head.slice(3)
          head = head.trimStart().toLowerCase()
          return head.startsWith('<svg')
            || /^<(?:!--|\?xml|!doctype)/.test(head) && /<svg[\s>]/.test(head)
        }
        default:
          return false
      }
    }

    /**
     * Add direct children of one directory that are icon candidates.
     * @param found - collected relative paths.
     * @param entries - directory listing entries.
     * @param dir - directory relative to the workspace root, or `''`.
     */
    function collectIconEntries(found, entries, dir) {
      if (!Array.isArray(entries)) return
      for (const entry of entries) {
        if (entry?.type !== 'file' || typeof entry.name !== 'string') continue
        const relative = dir === '' ? entry.name : `${dir}/${entry.name}`
        if (iconRank(relative) !== undefined) found.push(relative)
      }
    }

    /**
     * Call one Workspace file operation and flatten its RemoteResult.
     * @param run - operation returning a RemoteResult.
     * @returns the value, or the failure code.
     */
    async function remoteFileResult(run) {
      try {
        const result = await run()
        if (result !== null && typeof result === 'object' && result.ok === true) {
          return { value: result.value }
        }
        return { code: result?.error?.code }
      } catch (error) {
        return { code: error?.code }
      }
    }

    /**
     * Read the first bounded window of one candidate file.
     * A missing path ends this candidate's search; an unusable Session moves
     * on to the next authorizer.
     * @param face - `remote.workspaceFiles`.
     * @param authorizerSessionIds - Sessions that may authorize the read.
     * @param absolutePath - file to read.
     * @param signal - cancellation.
     * @returns the read result, or undefined.
     */
    async function readIconWindow(face, authorizerSessionIds, absolutePath, signal) {
      for (const sessionId of authorizerSessionIds.slice(0, ICON_AUTHORIZERS)) {
        if (signal?.aborted === true) return undefined
        const result = await remoteFileResult(() => face.readBytes(
          sessionId,
          absolutePath,
          { range: { offset: 0, length: ICON_MAX_BYTES } },
          signal,
        ))
        if (result.code === undefined) return result.value
        if (ICON_MISSING_CODES.has(result.code)) return undefined
      }
      return undefined
    }

    /**
     * Check one probe path, trying a usable authorizer for each attempt.
     * @param face - `remote.workspaceFiles`.
     * @param authorizerSessionIds - Sessions that may authorize the call.
     * @param absolutePath - file to stat.
     * @param signal - cancellation.
     * @returns whether the path is a regular file.
     */
    async function probeWorkspaceFile(face, authorizerSessionIds, absolutePath, signal) {
      for (const sessionId of authorizerSessionIds.slice(0, ICON_AUTHORIZERS)) {
        if (signal?.aborted === true) return false
        const result = await remoteFileResult(() => face.stat(sessionId, absolutePath, signal))
        if (result.value !== undefined) return true
        if (ICON_MISSING_CODES.has(result.code)) return false
      }
      return false
    }

    /**
     * Read one ranked candidate list and return the first accepted icon.
     * `attempts.count` bounds the total reads across every phase of one
     * workspace, so a corrupt root favicon cannot cost unbounded work.
     * @param face - `remote.workspaceFiles`.
     * @param options - workspace path, authorizing Sessions, signal, and accept hook.
     * @param paths - candidate paths relative to the workspace root.
     * @param attempts - shared read counter for this workspace.
     * @returns the chosen file, with the accept hook's value when one is configured.
     */
    async function readIconCandidate(face, options, paths, attempts) {
      const { workspacePath, authorizerSessionIds, signal, accept } = options
      for (const relative of rankIconPaths(paths)) {
        if (attempts.count >= ICON_ATTEMPTS || signal?.aborted === true) return undefined
        attempts.count += 1
        const type = iconType(relative)
        if (type === undefined) continue
        const read = await readIconWindow(face, authorizerSessionIds, joinFilePath(workspacePath, relative), signal)
        if (read === undefined || read.eof !== true) continue
        if (!isIconBytes(read.data, type)) continue
        const icon = { relative, type, data: read.data }
        if (accept === undefined) return icon
        const accepted = await accept(icon)
        if (accepted !== undefined) return { ...icon, accepted }
      }
      return undefined
    }

    /**
     * Read the best favicon from one workspace folder.
     * A root favicon is tried first; only when none can be shown do nested
     * directories and the weaker root names compete, so a corrupt root favicon
     * cannot hide a valid nested one. A workspace that cannot be listed falls
     * back to a short ranked probe of absolute paths. `accept` sees each
     * signature-valid candidate, so a browser that cannot decode one can ask
     * for the next.
     * @param face - `remote.workspaceFiles`, or undefined when the service is absent.
     * @param options - workspace path, member and authorizing Sessions, signal, and accept hook.
     * @returns the chosen file's relative path, media type, bytes, and accept value.
     */
    async function findWorkspaceIcon(face, options) {
      const { workspacePath, memberSessionIds, authorizerSessionIds, signal } = options
      if (face === undefined || (authorizerSessionIds?.length ?? 0) === 0) return undefined
      if (typeof workspacePath !== 'string' || workspacePath === '' || signal?.aborted === true) return undefined
      const attempts = { count: 0 }
      const memberSessionId = memberSessionIds?.[0]
      let rootEntries
      if (memberSessionId !== undefined) {
        const root = await remoteFileResult(() => face.list(memberSessionId, workspacePath, signal))
        if (root.value !== undefined) rootEntries = root.value.entries ?? []
      }
      if (rootEntries !== undefined) {
        const rootPaths = []
        collectIconEntries(rootPaths, rootEntries, '')
        const favicons = rootPaths.filter(relative => {
          const parts = iconParts(relative)
          return parts !== undefined && ICON_BASE_RANK[parts.base] === 0
        })
        const rootFavicon = await readIconCandidate(face, options, favicons, attempts)
        if (rootFavicon !== undefined) return rootFavicon
        const rest = rootPaths.filter(relative => !favicons.includes(relative))
        for (const dir of ICON_DIRS) {
          if (!rootEntries.some(entry => entry?.type === 'directory' && entry.name === dir)) continue
          if (signal?.aborted === true) break
          const listing = await remoteFileResult(
            () => face.list(memberSessionId, joinFilePath(workspacePath, dir), signal),
          )
          if (listing.value !== undefined) collectIconEntries(rest, listing.value.entries, dir)
        }
        return readIconCandidate(face, options, rest, attempts)
      }
      const probed = []
      for (const relative of ICON_PROBES) {
        if (probed.length >= ICON_PROBE_HITS || signal?.aborted === true) break
        if (await probeWorkspaceFile(face, authorizerSessionIds, joinFilePath(workspacePath, relative), signal)) {
          probed.push(relative)
        }
      }
      return readIconCandidate(face, options, probed, attempts)
    }
    // #endregion

    // #region preference
    const SETTINGS_KEY = 'dsh.workspace-status.settings.v1'
    /** Keys written before the plugin was renamed or split. */
    const LEGACY_SETTINGS_KEYS = [
      'dsh.workspace-colors.settings.v1',
      'dsh.workspace-open.settings.v1',
    ]

    /** @returns the persisted switches, defaulting both to on. */
    function readSettings() {
      for (const key of [SETTINGS_KEY, ...LEGACY_SETTINGS_KEYS]) {
        try {
          const raw = window.localStorage.getItem(key)
          if (raw === null) continue
          const parsed = JSON.parse(raw)
          if (parsed !== null && typeof parsed === 'object' && typeof parsed.colors === 'boolean') {
            return {
              colors: parsed.colors,
              // Settings written before favicons existed had one switch for the
              // whole layer, so an explicit "off" keeps the new feature off too.
              icons: typeof parsed.icons === 'boolean' ? parsed.icons : parsed.colors,
            }
          }
        } catch (_error) {
          // Storage disabled or corrupt: try the next key, then the default.
        }
      }
      return { colors: true, icons: true }
    }

    let settings = readSettings()
    // Pin the value (including one migrated from an older key) so a previous
    // plugin identity cannot overwrite it later.
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
    } catch (_error) {
      // An unavailable storage keeps the default for this page only.
    }
    const settingsListeners = new Set()

    /** @returns current switches. */
    function getSettings() {
      return settings
    }

    /**
     * @param listener - called after every change.
     * @returns unsubscribe.
     */
    function subscribeSettings(listener) {
      settingsListeners.add(listener)
      return () => { settingsListeners.delete(listener) }
    }

    /** @param patch - switches to replace. */
    function updateSettings(patch) {
      settings = { ...settings, ...patch }
      try {
        window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
      } catch (_error) {
        // An unavailable storage keeps the choice for this page only.
      }
      for (const listener of settingsListeners) listener()
    }

    /** @returns the live switches for a component. */
    function useSettings() {
      const [value, setValue] = React.useState(getSettings)
      React.useEffect(() => subscribeSettings(() => { setValue(getSettings()) }), [])
      return value
    }
    // #endregion

    // #region workspace favicon source
    /**
     * `remote.workspaceFiles` once the Workspace file service is mounted. This
     * plugin loads immediately, so the namespace can arrive after `apply`.
     */
    let remoteIconFace
    const remoteIconListeners = new Set()

    /** @returns the mounted Workspace file namespace, or undefined. */
    function getRemoteIconFace() {
      return remoteIconFace
    }

    /**
     * @param listener - called when the namespace mounts or unmounts.
     * @returns unsubscribe.
     */
    function subscribeRemoteIconFace(listener) {
      remoteIconListeners.add(listener)
      return () => { remoteIconListeners.delete(listener) }
    }

    /** @param face - the namespace, or undefined. */
    function setRemoteIconFace(face) {
      if (remoteIconFace === face) return
      remoteIconFace = face
      for (const listener of remoteIconListeners) listener()
    }

    /** @returns the live namespace for a component. */
    function useRemoteIconFace() {
      const [value, setValue] = React.useState(getRemoteIconFace)
      React.useEffect(
        () => subscribeRemoteIconFace(() => { setValue(getRemoteIconFace()) }),
        [],
      )
      return value
    }

    // #endregion

    /** Theme palette colors shared with the Session status dots. */
    const TONE_COLOR = {
      attention: 'var(--dsw-alias-state-error-primary)',
      busy: 'var(--dsw-alias-state-warn-primary)',
      done: 'var(--dsw-alias-state-success-primary)',
    }
    const PULSE_NAME = 'dsh-workspace-status-busy-pulse'
    /** Workspace header rows carry `workspace:<workspaceId>`; ungrouped is empty. */
    const WORKSPACE_ROW_SELECTOR = '[data-row-key^="workspace:"]'
    const WORKSPACE_ROW_PREFIX = 'workspace:'
    /** Set on a row whose leading cell paints the workspace favicon. */
    const FAVICON_ATTRIBUTE = 'data-dsh-workspace-favicon'
    /** Set on a favicon row whose workspace holds the current session. */
    const ACTIVE_ATTRIBUTE = 'data-dsh-workspace-active'
    const EMPTY_TONES = new Map()

    /** Shared stylesheet: the busy pulse and the settings row. */
    const STYLES = `
@keyframes ${PULSE_NAME}{0%,100%{opacity:1}50%{opacity:.45}}
.dsh-workspace-status-row{display:flex;flex-direction:column;gap:12px;padding:16px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}
.dsh-workspace-status-row-head{display:flex;flex-direction:column;gap:4px}
.dsh-workspace-status-row-title{font-size:14px;font-weight:400;line-height:22px;color:var(--dsw-alias-label-primary)}
.dsh-workspace-status-row-desc{font-size:12px;font-weight:400;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.dsh-workspace-status-option{display:flex;align-items:center;justify-content:space-between;gap:16px;cursor:pointer}
.dsh-workspace-status-option-label{font-size:13px;font-weight:400;line-height:20px;color:var(--dsw-alias-label-secondary)}
.dsh-workspace-status-switch{appearance:none;-webkit-appearance:none;flex:none;position:relative;width:34px;height:20px;margin:0;border:0;border-radius:999px;background:var(--dsw-alias-interactive-bg-hover);cursor:pointer;transition:background 120ms ease}
.dsh-workspace-status-switch::after{content:'';position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-label-primary);transition:transform 120ms ease}
.dsh-workspace-status-switch:checked{background:var(--dsw-alias-brand-primary)}
.dsh-workspace-status-switch:checked::after{transform:translateX(14px);background:var(--dsw-alias-bg-base)}
.dsh-workspace-status-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
[data-dsh-workspace-favicon="1"] > span:first-child{height:16px;border-radius:4px;background-position:center;background-repeat:no-repeat;background-size:contain}
[data-dsh-workspace-favicon="1"] > span:first-child > svg{visibility:hidden}
[data-dsh-workspace-favicon="1"][data-dsh-workspace-tone] > span:first-child,
[data-dsh-workspace-favicon="1"][data-dsh-workspace-active] > span:first-child{box-shadow:0 0 0 1.5px currentColor}
`

    let reducedMotionQuery
    /** @returns true when the user asked the platform not to animate. */
    function prefersReducedMotion() {
      if (reducedMotionQuery === undefined) {
        reducedMotionQuery = typeof window.matchMedia === 'function'
          ? window.matchMedia('(prefers-reduced-motion: reduce)')
          : null
      }
      return reducedMotionQuery?.matches === true
    }

    /** @param row - workspace header row. @returns its 16px leading glyph cell. */
    function folderCell(row) {
      const cell = row.firstElementChild
      return cell === null || cell === undefined ? undefined : cell
    }

    /**
     * The shipped folder cell carries the active class while its Workspace
     * holds the current session. The class token is hashed but keeps its local
     * name; a renamed token only costs the blue active ring.
     * @param cell - leading glyph cell.
     * @returns whether the shipped glyph is in its active state.
     */
    function cellShowsActive(cell) {
      for (const token of cell.classList) {
        if (token.toLowerCase().includes('folderactive')) return true
      }
      return false
    }

    /**
     * Paint the shipped folder glyph for each current row. Inline `color`
     * overrides the shipped `.slot` / `.folderActive` rules without touching
     * the icon, so the open/closed shape and the hover chevron stay intact.
     * @param tones - tone by Workspace key.
     */
    function applyWorkspaceTones(tones) {
      const animated = !prefersReducedMotion()
      for (const row of document.querySelectorAll(WORKSPACE_ROW_SELECTOR)) {
        const cell = folderCell(row)
        if (cell === undefined) continue
        const key = row.getAttribute('data-row-key')?.slice(WORKSPACE_ROW_PREFIX.length)
        const tone = key === undefined ? undefined : tones.get(key)
        if (tone === undefined) {
          if (row.hasAttribute('data-dsh-workspace-tone')) row.removeAttribute('data-dsh-workspace-tone')
        } else {
          row.setAttribute('data-dsh-workspace-tone', tone)
        }
        const color = tone === undefined ? '' : TONE_COLOR[tone]
        if (cell.style.color !== color) cell.style.color = color
        const animation = tone === 'busy' && animated ? `${PULSE_NAME} 1.6s ease-in-out infinite` : ''
        if (cell.style.animation !== animation) cell.style.animation = animation
      }
    }

    /** Restore the shipped colors when the layer unloads. */
    function clearWorkspaceTones() {
      for (const row of document.querySelectorAll(WORKSPACE_ROW_SELECTOR)) {
        if (row.hasAttribute('data-dsh-workspace-tone')) row.removeAttribute('data-dsh-workspace-tone')
        const cell = folderCell(row)
        if (cell === undefined) continue
        cell.style.color = ''
        cell.style.animation = ''
      }
    }

    /**
     * Turn Host bytes into a renderable URL, or undefined when the browser
     * cannot decode them.
     * @param icon - chosen file bytes and media type.
     * @returns an object URL owned by the caller.
     */
    async function iconObjectUrl(icon) {
      const url = URL.createObjectURL(new Blob([icon.data], { type: icon.type }))
      try {
        if (typeof Image === 'function') {
          const image = new Image()
          image.src = url
          if (typeof image.decode === 'function') await image.decode()
        }
        return url
      } catch (_error) {
        URL.revokeObjectURL(url)
        return undefined
      }
    }

    /**
     * Paint each workspace's favicon into the shipped leading glyph cell. The
     * image is a background so the shipped hover-swap to the expand chevron
     * keeps working; the ring is the CSS `currentColor` already holding the tone.
     * @param workspaces - Workspace snapshot.
     * @param urls - object URL by Workspace path.
     */
    function applyWorkspaceIcons(workspaces, urls) {
      const paths = new Map()
      for (const workspace of workspaces?.items ?? []) {
        if (typeof workspace.path === 'string') paths.set(String(workspace.workspaceId), workspace.path)
      }
      for (const row of document.querySelectorAll(WORKSPACE_ROW_SELECTOR)) {
        const key = row.getAttribute('data-row-key')?.slice(WORKSPACE_ROW_PREFIX.length)
        const path = key === undefined ? undefined : paths.get(key)
        const url = path === undefined ? undefined : urls.get(path)
        const cell = folderCell(row)
        if (cell === undefined) continue
        if (url === undefined) {
          if (row.hasAttribute(FAVICON_ATTRIBUTE)) row.removeAttribute(FAVICON_ATTRIBUTE)
          if (row.hasAttribute(ACTIVE_ATTRIBUTE)) row.removeAttribute(ACTIVE_ATTRIBUTE)
          if (cell.style.backgroundImage !== '') cell.style.backgroundImage = ''
        } else {
          row.setAttribute(FAVICON_ATTRIBUTE, '1')
          if (cellShowsActive(cell)) row.setAttribute(ACTIVE_ATTRIBUTE, '1')
          else if (row.hasAttribute(ACTIVE_ATTRIBUTE)) row.removeAttribute(ACTIVE_ATTRIBUTE)
          const value = `url("${url}")`
          if (cell.style.backgroundImage !== value) cell.style.backgroundImage = value
        }
      }
    }

    /** Restore the shipped folder glyph when the layer unloads. */
    function clearWorkspaceIcons() {
      for (const row of document.querySelectorAll(WORKSPACE_ROW_SELECTOR)) {
        if (row.hasAttribute(FAVICON_ATTRIBUTE)) row.removeAttribute(FAVICON_ATTRIBUTE)
        if (row.hasAttribute(ACTIVE_ATTRIBUTE)) row.removeAttribute(ACTIVE_ATTRIBUTE)
        const cell = folderCell(row)
        if (cell !== undefined) cell.style.backgroundImage = ''
      }
    }

    /**
     * Renderless frame-wide layer: computes the tone rollup from the Session,
     * status, and Workspace snapshots, reads each workspace's favicon once per
     * page, and repaints after the sidebar mounts or replaces a header row.
     * @param props - standard slot hooks.
     */
    function WorkspacePainter({ useWorkspaces, useSessions, useSessionStatus }) {
      const workspaces = useWorkspaces(state => state)
      const list = useSessions(state => state)
      const statuses = useSessionStatus(state => state)
      const settings = useSettings()
      const remoteFace = useRemoteIconFace()
      const colorsOn = settings.colors === true
      const iconsOn = settings.icons === true
      const latestWorkspaces = React.useRef(workspaces)
      const latestTones = React.useRef(EMPTY_TONES)
      const iconUrls = React.useRef(new Map())
      const iconProbes = React.useRef(new Map())
      const iconsWereOn = React.useRef(iconsOn)
      const liveSwitches = React.useRef({ colors: colorsOn, icons: iconsOn })
      latestWorkspaces.current = workspaces
      liveSwitches.current = { colors: colorsOn, icons: iconsOn }

      const tones = React.useMemo(
        () => workspaceTones(workspaces, list, statuses),
        [workspaces, list, statuses],
      )
      latestTones.current = tones

      React.useEffect(() => {
        if (!colorsOn) return undefined
        applyWorkspaceTones(tones)
        return () => { clearWorkspaceTones() }
      }, [tones, colorsOn])

      const workspaceKey = React.useMemo(
        () => (workspaces?.items ?? [])
          .map(workspace => `${workspace.workspaceId}\u0000${workspace.path}`)
          .join('\u0001'),
        [workspaces],
      )
      const authorizerId = list?.ids?.[0]

      React.useEffect(() => {
        if (!iconsOn) {
          iconsWereOn.current = false
          clearWorkspaceIcons()
          return undefined
        }
        if (!iconsWereOn.current) {
          // Turning the switch back on is the explicit refresh: discard the
          // previous reads so every workspace is looked at again.
          iconsWereOn.current = true
          for (const url of iconUrls.current.values()) URL.revokeObjectURL(url)
          iconUrls.current.clear()
          iconProbes.current.clear()
        }
        applyWorkspaceIcons(latestWorkspaces.current, iconUrls.current)
        if (remoteFace === undefined || authorizerId === undefined) return undefined
        const controller = new AbortController()
        const authorizers = (list?.ids ?? []).slice()
        const paths = new Set()
        for (const workspace of workspaces?.items ?? []) {
          if (typeof workspace.path === 'string' && workspace.path !== '') paths.add(workspace.path)
        }
        for (const [path, url] of iconUrls.current) {
          if (paths.has(path)) continue
          URL.revokeObjectURL(url)
          iconUrls.current.delete(path)
        }
        for (const path of iconProbes.current.keys()) {
          if (!paths.has(path)) iconProbes.current.delete(path)
        }
        let live = true
        for (const workspace of workspaces?.items ?? []) {
          const path = workspace.path
          if (typeof path !== 'string' || path === '' || iconProbes.current.has(path)) continue
          iconProbes.current.set(path, 'pending')
          const memberSessionIds = Array.isArray(workspace.sessionIds) ? workspace.sessionIds : []
          void (async () => {
            try {
              const icon = await findWorkspaceIcon(remoteFace, {
                workspacePath: path,
                memberSessionIds,
                authorizerSessionIds: authorizers,
                signal: controller.signal,
                accept: iconObjectUrl,
              })
              if (!live) {
                if (icon?.accepted !== undefined) URL.revokeObjectURL(icon.accepted)
                return
              }
              if (icon?.accepted === undefined) {
                iconProbes.current.set(path, 'miss')
                return
              }
              iconUrls.current.set(path, icon.accepted)
              iconProbes.current.set(path, 'hit')
              applyWorkspaceIcons(latestWorkspaces.current, iconUrls.current)
            } catch (_error) {
              if (live) iconProbes.current.set(path, 'miss')
            }
          })()
        }
        return () => {
          live = false
          controller.abort()
          for (const [path, state] of iconProbes.current) {
            if (state === 'pending') iconProbes.current.delete(path)
          }
        }
      }, [iconsOn, remoteFace, authorizerId, workspaceKey])

      React.useEffect(() => {
        // The sidebar can remount the list area on layout changes, so observe
        // the document and repaint only when a workspace row is added.
        const reapply = () => {
          const active = liveSwitches.current
          if (active.colors) applyWorkspaceTones(latestTones.current)
          if (active.icons) applyWorkspaceIcons(latestWorkspaces.current, iconUrls.current)
        }
        const observer = new MutationObserver((records) => {
          for (const record of records) {
            if (record.type === 'attributes') {
              // The active Workspace toggles the shipped folder class, which
              // moves the blue ring; repaint only when that cell changed.
              const target = record.target
              if (target?.parentElement?.matches?.(WORKSPACE_ROW_SELECTOR) === true
                && target.parentElement.firstElementChild === target) {
                reapply()
                return
              }
              continue
            }
            for (const node of record.addedNodes) {
              if (node.nodeType !== 1) continue
              if (node.matches?.(WORKSPACE_ROW_SELECTOR) === true
                || node.querySelector?.(WORKSPACE_ROW_SELECTOR) !== null) {
                reapply()
                return
              }
            }
          }
        })
        observer.observe(document.body, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['class'],
        })
        reapply()
        return () => {
          observer.disconnect()
          clearWorkspaceTones()
          clearWorkspaceIcons()
        }
      }, [])

      React.useEffect(() => () => {
        for (const url of iconUrls.current.values()) URL.revokeObjectURL(url)
        iconUrls.current.clear()
        iconProbes.current.clear()
      }, [])

      return null
    }

    /**
     * Frame-wide seat that always carries the shared stylesheet and mounts the
     * painter only while a preference needs it.
     * @param props - slot props.
     */
    function WorkspaceStatusOverlay(props) {
      const settings = useSettings()
      const canPaint = props.useWorkspaces !== undefined
        && props.useSessions !== undefined
        && props.useSessionStatus !== undefined
      const wanted = settings.colors === true || settings.icons === true
      return h(React.Fragment, null,
        h('style', { 'data-dsh-workspace-status': 'styles' }, STYLES),
        wanted && canPaint ? h(WorkspacePainter, props) : null,
      )
    }

    /**
     * One labelled switch inside the settings card.
     * @param props - label, checked state, and change callback.
     */
    function SettingsSwitch({ label, checked, onChange }) {
      return h('label', { className: 'dsh-workspace-status-option' },
        h('span', { className: 'dsh-workspace-status-option-label' }, label),
        h('input', {
          type: 'checkbox',
          className: 'dsh-workspace-status-switch',
          checked,
          onChange: (event) => { onChange(event.target.checked) },
        }))
    }

    /**
     * General-settings row with the color and favicon switches.
     * @param props - localized copy.
     */
    function WorkspaceColorsSettingsRow({ t }) {
      const settings = useSettings()
      return h('div', {
        className: 'dsh-workspace-status-row',
        'data-dsh-workspace-status': 'settings-row',
      },
      h('div', { className: 'dsh-workspace-status-row-head' },
        h('div', { className: 'dsh-workspace-status-row-title' }, t('settings.title')),
        h('div', { className: 'dsh-workspace-status-row-desc' }, t('settings.description'))),
      h(SettingsSwitch, {
        label: t('settings.toggle'),
        checked: settings.colors === true,
        onChange: (value) => { updateSettings({ colors: value }) },
      }),
      h(SettingsSwitch, {
        label: t('settings.icons'),
        checked: settings.icons === true,
        onChange: (value) => { updateSettings({ icons: value }) },
      }))
    }

    return {
      inject: ['locale', 'slots'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'workspace-status: dictionaries')

        // The Favicon reader is optional: without the Workspace file service,
        // the folder glyph and its status colors keep working on their own.
        try {
          ctx.inject(['remote', 'remote.workspaceFiles'], (sub) => {
            let face
            try {
              face = sub.remote.workspaceFiles
            } catch (_error) {
              return
            }
            sub.effect(() => {
              setRemoteIconFace(face)
              return () => { setRemoteIconFace(undefined) }
            }, 'workspace-status: favicon source')
          })
        } catch (_error) {
          // A composition without the Remote carrier keeps the color layer.
        }

        ctx.slots.inject('settings.general.item', () => ctx.slots.register({
          name: 'settings.general.item',
          id: 'workspace-status',
          order: 51,
          locale: NS,
        }, WorkspaceColorsSettingsRow))

        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'workspace-status.tone',
          order: 41,
        }, WorkspaceStatusOverlay))
      },
    }
  },
})
