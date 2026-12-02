// Engine-level tests: run with `claude plugin test plugins/impact-check`.
// Nothing sits beneath the plugin: each `on` hook here stands for the engine.
import { expect, test } from 'claude-code/testing'

const HOME = '/Users/me'
const CWD = '/Users/me/proj'

const PANE = {
  plugin: 'impact-check',
  component: 'Pane',
  requestId: 'impact-check',
  props: {
    title: 'Impact check',
    isFocused: true,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 24 },
    view: {},
  },
} as const

// The engine's side of everything the mod calls on `$`.
function engine(on: any, opts: { verdict?: 'allow' | 'ask' | 'deny'; onOpen?: () => void; argv?: string[][] } = {}) {
  const ran: string[] = []
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'impact-check' } }))
  on('session.start', (_: unknown, e: any) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: CWD }))
  on('session.info', () => ({ value: { platform: 'macos' } }))
  on('env.get', (_: unknown, e: any) => ({ value: e.name === 'HOME' ? HOME : undefined }))
  // Time runs 60x fast, so a hold no press reaches times out in ~10 s instead of hanging.
  const start = Date.now()
  on('clock.now', () => ({ value: (Date.now() - start) * 60 }))
  on('ui.open', () => {
    opts.onOpen?.()
    return { value: { isPlaced: true } }
  })
  on('ui.close', () => ({ value: undefined }))
  on('ui.invalidate', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', (_: unknown, e: any): any => {
    opts.argv?.push([...e.argv])
    if (e.argv[0] === 'bash' && String(e.argv[2]).includes('realpath')) {
      // REALPATH_SCRIPT: ~/proj/keys is a symlink to ~/.ssh
      const p = String(e.argv[4])
      const real = p.startsWith(`${CWD}/keys/`) ? p.replace(`${CWD}/keys/`, `${HOME}/.ssh/`) : p
      return { value: { exitCode: 0, stdout: `${real}\n`, stderr: '' } }
    }
    if (e.argv[0] === 'bash' && String(e.argv[2]).includes('find .')) {
      return { value: { exitCode: 0, stdout: 'api/.env.staging\n', stderr: '' } } // FIND_SECRETS_SCRIPT
    }
    if (e.argv[0] === 'bash') {
      // RM_SCRIPT's answer: 2 files, 3 KB, 1 path; then the file list.
      return { value: { exitCode: 0, stdout: '2 3072 1\nbuild/a.o\nbuild/b.o\n', stderr: '' } }
    }
    // sleep: really wait a little, so the hold loop yields to the test's press
    return new Promise(resolve => setTimeout(() => resolve({ value: { exitCode: 0, stdout: '', stderr: '' } }), 10))
  })
  // The rules' verdict: the given one for Bash, allow for the file tools.
  // The rules' verdict: `ls` and the file tools are allowed; any other Bash gets the given one.
  on('tool.check', (_: unknown, e: any) =>
    e.tool !== 'Bash' || e.input?.command === 'ls'
      ? { decision: 'allow' }
      : { decision: opts.verdict ?? 'ask', reason: 'Bash(rm:*) asks' },
  )
  on('tool.call', (_: unknown, e: any) => {
    ran.push(e.tool === 'Bash' ? e.command : `${e.tool} ${e.file_path ?? e.path ?? ''}${e.glob ? ` glob=${e.glob}` : ''}`)
    return { result: {} }
  })
  return ran
}

test('Read of a secret file is refused; an exempt one runs', async ($, on) => {
  const ran = engine(on)
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })

  const refused: any = await $.tool.call({ tool: 'Read', file_path: `${HOME}/.ssh/id_ed25519` } as any)
  expect(JSON.stringify(refused)).toMatch(/secret-file pattern ~\/\.ssh/)

  await $.tool.call({ tool: 'Read', file_path: `${CWD}/.env.example` } as any)
  await $.tool.call({ tool: 'Grep', path: `${CWD}/src` } as any)
  expect(ran).toEqual([`Read ${CWD}/.env.example`, `Grep ${CWD}/src glob=!{.env,.env.*}`])
})

test('/impact-check secrets off lets the read through', async ($, on) => {
  const ran = engine(on)
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })
  const out: any = await $.command.run({ command: 'impact-check', args: 'secrets off' } as any)
  expect(String(out?.text)).toMatch(/off for this session/)
  await $.tool.call({ tool: 'Read', file_path: `${CWD}/.env` } as any)
  expect(ran).toEqual([`Read ${CWD}/.env`])
})

// The user's settings.json for /impact-check secrets sandbox: one file, versioned.
function settingsFile(on: any, initial: string | undefined) {
  const PATH = `${HOME}/.claude/settings.json`
  const file = { text: initial, version: 1, writes: 0, changeBeforeWrite: false }
  on('fs.exists', (_: unknown, e: any) => ({ value: e.path === PATH && file.text !== undefined }))
  on('fs.stat', (_: unknown, e: any) => ({
    value: { kind: 'file', size: file.text?.length ?? 0, mtimeMs: 0, isLink: false, version: file.version, ...(e.resolve && { realPath: e.path }) },
  }))
  on('fs.read', () => ({ value: file.text }))
  on('fs.write', (_: unknown, e: any) => {
    if (file.changeBeforeWrite) file.version += 1 // someone else saved the file meanwhile
    const now = file.text === undefined ? 0 : file.version
    if (e.ifVersion !== undefined && e.ifVersion !== now) return { value: { isSet: false, version: now } }
    file.text = e.text
    file.version += 1
    file.writes += 1
    return { value: { isSet: true, version: file.version } }
  })
  return file
}

test('/impact-check secrets sandbox previews and changes nothing', async ($, on) => {
  engine(on)
  const file = settingsFile(on, '{\n  "model": "x",\n  "sandbox": { "filesystem": { "denyRead": ["~/.ssh"] } }\n}\n')
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })
  const out: any = await $.command.run({ command: 'impact-check', args: 'secrets sandbox' } as any)
  expect(String(out?.text)).toMatch(/denyRead +\+ ~\/\.aws/)
  expect(String(out?.text)).not.toMatch(/\+ ~\/\.ssh/)
  expect(String(out?.text)).toMatch(/secrets sandbox apply/)
  expect(file.writes).toBe(0)
})

test('/impact-check secrets sandbox apply adds the entries and keeps the rest', async ($, on) => {
  engine(on)
  const file = settingsFile(on, '{\n  "model": "x",\n  "sandbox": { "enabled": true, "filesystem": { "denyRead": ["~/private"] } }\n}\n')
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })
  const out: any = await $.command.run({ command: 'impact-check', args: 'secrets sandbox apply' } as any)
  expect(String(out?.text)).toMatch(/^Changed \/Users\/me\/\.claude\/settings\.json/)
  const saved = JSON.parse(String(file.text))
  expect(saved.model).toBe('x')
  expect(saved.sandbox.enabled).toBe(true)
  expect(saved.sandbox.filesystem.denyRead[0]).toBe('~/private')
  expect(saved.sandbox.filesystem.denyRead).toContain('~/.ssh')
  expect(saved.sandbox.filesystem.allowRead).toContain('/**/.env.example')
  expect(saved.sandbox.filesystem.denyRead).toContain('/**/.env')

  const again: any = await $.command.run({ command: 'impact-check', args: 'secrets sandbox apply' } as any)
  expect(String(again?.text)).toMatch(/^Nothing to change/)
  expect(file.writes).toBe(1)
})

test('/impact-check secrets sandbox apply moves 0.1.8 relative globs to absolute ones', async ($, on) => {
  engine(on)
  const file = settingsFile(on, JSON.stringify({ sandbox: { filesystem: { denyRead: ['~/.ssh', '**/.env', '**/.env.*'], allowRead: ['**/.env.example'] } } }, null, 2))
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })
  const preview: any = await $.command.run({ command: 'impact-check', args: 'secrets sandbox' } as any)
  expect(String(preview?.text)).toMatch(/denyRead +- \*\*\/\.env, \*\*\/\.env\.\*/)
  await $.command.run({ command: 'impact-check', args: 'secrets sandbox apply' } as any)
  const fsys = JSON.parse(String(file.text)).sandbox.filesystem
  expect(fsys.denyRead).not.toContain('**/.env')
  expect(fsys.denyRead).toContain('/**/.env.*')
  expect(fsys.allowRead).not.toContain('**/.env.example')
  expect(fsys.allowRead).toContain('/**/.env.example')
})

test('/impact-check secrets sandbox apply writes nothing when the file changed meanwhile', async ($, on) => {
  engine(on)
  const file = settingsFile(on, '{}')
  file.changeBeforeWrite = true
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })
  const out: any = await $.command.run({ command: 'impact-check', args: 'secrets sandbox apply' } as any)
  expect(String(out?.text)).toMatch(/changed while impact-check was reading it/)
  expect(file.text).toBe('{}')
})

test('/impact-check secrets sandbox leaves a file that is not JSON alone', async ($, on) => {
  engine(on)
  const file = settingsFile(on, '{ "model": x }')
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })
  const out: any = await $.command.run({ command: 'impact-check', args: 'secrets sandbox apply' } as any)
  expect(String(out?.text)).toMatch(/couldn't read your user settings/)
  expect(file.writes).toBe(0)
})

test('/impact-check secrets sandbox apply creates a missing settings.json', async ($, on) => {
  engine(on)
  const file = settingsFile(on, undefined)
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'impact-check', args: 'secrets sandbox apply' } as any)
  expect(JSON.parse(String(file.text)).sandbox.filesystem.denyRead).toContain('~/.ssh')
})

test('Proceed runs an ask-listed command with no second approval', async ($, on) => {
  let opened!: () => void
  const isOpen = new Promise<void>(resolve => (opened = resolve))
  const ran = engine(on, { verdict: 'ask', onOpen: () => opened() })
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })

  const call = $.tool.call({ tool: 'Bash', command: 'rm -rf build' } as any)
  await isOpen
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  expect((await ui.find({ type: 'Text', text: /delete 2 files/ }))?.text).toMatch(/delete 2 files/)
  await ui.press({ key: 'proceed' } as any)
  await call
  await ui.unmount()

  // The test's tool.check answers ask; only the pane's approval lets it run.
  expect(ran).toEqual(['rm -rf build'])
})

test('Cancel refuses the command and says why', async ($, on) => {
  let opened!: () => void
  const isOpen = new Promise<void>(resolve => (opened = resolve))
  const ran = engine(on, { verdict: 'ask', onOpen: () => opened() })
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })

  const call = $.tool.call({ tool: 'Bash', command: 'rm -rf build' } as any)
  await isOpen
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' } as any)
  await ui.press({ key: 'cancel' } as any)
  const result: any = await call
  await ui.unmount()

  expect(ran).toEqual([])
  expect(JSON.stringify(result)).toMatch(/the user pressed Cancel/)
})

test('a denied command gets no pane', async ($, on) => {
  let paneOpened = false
  const ran = engine(on, { verdict: 'deny', onOpen: () => (paneOpened = true) })
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'rm -rf build' } as any)
  expect(paneOpened).toBe(false)
  expect(ran).toEqual([])
})

test('a harmless command passes straight through', async ($, on) => {
  let paneOpened = false
  const ran = engine(on, { verdict: 'allow', onOpen: () => (paneOpened = true) })
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'ls -la' } as any)
  expect(paneOpened).toBe(false)
  expect(ran).toEqual(['ls -la'])
})

test('control: an ask with no pane approval is not run here', async ($, on) => {
  // Proves the Proceed test means something: the same ask verdict, for a command
  // impact-check doesn't hold, is refused (the kit has no person to prompt).
  const ran = engine(on, { verdict: 'ask' })
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'curl https://example.com' } as any)
  expect(ran).toEqual([])
})

test('a symlink into a secret folder is refused', async ($, on) => {
  const ran = engine(on)
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })
  const refused: any = await $.tool.call({ tool: 'Read', file_path: `${CWD}/keys/id_ed25519` } as any)
  expect(JSON.stringify(refused)).toMatch(/secret-file pattern ~\/\.ssh/)
  await $.tool.call({ tool: 'Read', file_path: `${CWD}/notes.md` } as any)
  expect(ran).toEqual([`Read ${CWD}/notes.md`])
})

// Proceed on `rm -rf build` plus another part, with the given verdict for that part.
async function proceedWith($: any, on: any, command: string) {
  let opened!: () => void
  const isOpen = new Promise<void>(resolve => (opened = resolve))
  const ran = engine(on, { verdict: 'ask', onOpen: () => opened() })
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })
  const call = $.tool.call({ tool: 'Bash', command } as any)
  await isOpen
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  const hint = (await ui.find({ type: 'Text', text: /approval/ }))?.text
  await ui.press({ key: 'proceed' } as any)
  await call
  await ui.unmount()
  return { ran, hint }
}

test('Proceed is the approval when the other parts are allowed on their own', async ($, on) => {
  const { ran, hint } = await proceedWith($, on, 'rm -rf build && ls')
  expect(hint).toMatch(/also counts as the permission approval/)
  expect(ran).toEqual(['rm -rf build && ls'])
})

test('a part the pane does not show keeps its own prompt after Proceed', async ($, on) => {
  const { ran, hint } = await proceedWith($, on, 'rm -rf build; curl -s https://example.com')
  expect(hint).toMatch(/need their own approval/)
  // The kit has no person to prompt, so the remaining ask refuses the call.
  expect(ran).toEqual([])
})

test('a command substitution in the shown part keeps the prompt', async ($, on) => {
  const { ran, hint } = await proceedWith($, on, 'rm -rf $(cat list.txt)')
  expect(hint).toMatch(/need their own approval/)
  expect(ran).toEqual([])
})

test('migrations are not listed before approval unless the rules allow them', async ($, on) => {
  let opened!: () => void
  const isOpen = new Promise<void>(resolve => (opened = resolve))
  const argv: string[][] = []
  engine(on, { verdict: 'ask', onOpen: () => opened(), argv })
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })
  const call = $.tool.call({ tool: 'Bash', command: 'python3 manage.py migrate' } as any)
  await isOpen
  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' } as any)
  expect((await ui.find({ type: 'Text', text: /Not measured/ }))?.text).toMatch(/project's own code/)
  await ui.press({ key: 'cancel' } as any)
  await call
  await ui.unmount()
  expect(argv.some(a => a[0] === 'python3')).toBe(false)
})

test('Grep over the home folder is refused', async ($, on) => {
  const ran = engine(on)
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })
  const refused: any = await $.tool.call({ tool: 'Grep', path: HOME, pattern: 'token' } as any)
  expect(JSON.stringify(refused)).toMatch(/contains ~\/\.ssh/)
  expect(ran).toEqual([])
})

test('a Grep filter that selects a secret file under the root is refused', async ($, on) => {
  const ran = engine(on)
  await $.session.start({ cwd: CWD, surface: 'desktop', isInteractive: true })
  const refused: any = await $.tool.call({ tool: 'Grep', path: CWD, glob: '*.staging', pattern: 'KEY' } as any)
  expect(JSON.stringify(refused)).toMatch(/selects api\/\.env\.staging/)
  await $.tool.call({ tool: 'Grep', path: CWD, glob: '*.py', pattern: 'KEY' } as any)
  expect(ran).toEqual([`Grep ${CWD} glob=*.py`])
})

test('a cd with a substitution keeps the prompt', async ($, on) => {
  const { ran, hint } = await proceedWith($, on, 'cd $(echo sub) && rm -rf build')
  expect(hint).toMatch(/need their own approval/)
  expect(ran).toEqual([])
})

test('a background & keeps the prompt', async ($, on) => {
  const { ran, hint } = await proceedWith($, on, 'rm -rf build & ls')
  expect(hint).toMatch(/need their own approval/)
  expect(ran).toEqual([])
})

test('a $VARIABLE keeps the prompt: the dry run measured only the literal paths', async ($, on) => {
  const { ran, hint } = await proceedWith($, on, 'rm -rf build $TARGET')
  expect(hint).toMatch(/need their own approval/)
  expect(ran).toEqual([])
})
