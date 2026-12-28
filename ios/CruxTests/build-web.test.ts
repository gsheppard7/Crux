import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

/** Runs the Xcode build phase on a small stand-in project, with a fake node and npm. Needs no Xcode. */
const SCRIPT = path.resolve('ios/Crux/Scripts/build-web.sh')

let repo: string
const inRepo = (...parts: string[]) => path.join(repo, ...parts)

function write(file: string, text: string, mode?: number) {
  fs.mkdirSync(path.dirname(inRepo(file)), { recursive: true })
  fs.writeFileSync(inRepo(file), text, { mode })
}

function build(nodeDir = 'bin') {
  const run = spawnSync('/bin/bash', [SCRIPT], {
    encoding: 'utf8',
    env: {
      HOME: repo,
      PATH: '/usr/bin:/bin',
      SRCROOT: inRepo('ios'),
      TARGET_BUILD_DIR: inRepo('products'),
      UNLOCALIZED_RESOURCES_FOLDER_PATH: 'Crux.app',
      CRUX_NODE_DIR: inRepo(nodeDir),
    },
  })
  return { status: run.status, errors: run.stderr }
}

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'crux-build-web-'))
  fs.mkdirSync(inRepo('ios'))
  write('package.json', '{}')
  write('bin/node', '#!/bin/sh\nif [ "$1" = "-p" ]; then echo 22; else echo v22.0.0; fi\n', 0o755)
  // Stands in for `npm run build`: publishes `site` as `dist`, and records any other use.
  write('bin/npm', '#!/bin/sh\necho "$*" >> npm-calls\n[ -d site ] || exit 0\nrm -rf dist\ncp -R site dist\n', 0o755)
  write('node_modules/.bin/tsc', '#!/bin/sh\n', 0o755)
  write('node_modules/.bin/vite', '#!/bin/sh\n', 0o755)
  write('site/index.html', '<link href="/favicon.svg"><script type="module" src="/assets/app.js"></script>')
  write('site/favicon.svg', '<svg/>')
  write('site/assets/app.js', 'current')
})

afterEach(() => fs.rmSync(repo, { recursive: true, force: true }))

describe('iPhone build phase', () => {
  it.each<[string, () => void, RegExp]>([
    ['node_modules is missing', () => fs.rmSync(inRepo('node_modules'), { recursive: true }), /^error: node_modules is missing\. Run 'npm ci'/m],
    ['node_modules is incomplete', () => fs.rmSync(inRepo('node_modules/.bin/vite')), /^error: node_modules is incomplete \(vite is missing\)/m],
    ['the build makes no dist', () => fs.rmSync(inRepo('site'), { recursive: true }), /^error: dist\/index\.html is missing/m],
    ['a referenced file is missing', () => fs.rmSync(inRepo('site/assets/app.js')), /^error: dist\/index\.html refers to \/assets\/app\.js/m],
  ])('stops with a readable error when %s', (_name, breakIt, message) => {
    breakIt()
    const { status, errors } = build()
    expect(errors).toMatch(message)
    expect(status).toBe(1)
    expect(fs.existsSync(inRepo('products'))).toBe(false)
  })

  it('stops with a readable error when the chosen folder has no Node', () => {
    const { status, errors } = build('ios')
    expect(errors).toMatch(/^error: CRUX_NODE_DIR is .* no working node 20\+ and npm/m)
    expect(status).toBe(1)
  })

  // The script copies with a macOS-only option of cp.
  it.skipIf(process.platform !== 'darwin')('copies the current build, removes old files and never installs', () => {
    write('products/Crux.app/web/assets/old.js', 'old')
    const { status, errors } = build()
    expect(status, errors).toBe(0)
    const web = inRepo('products/Crux.app/web')
    expect(fs.readFileSync(path.join(web, 'assets/app.js'), 'utf8')).toBe('current')
    expect(fs.readFileSync(path.join(web, 'index.html'), 'utf8')).toBe(fs.readFileSync(inRepo('dist/index.html'), 'utf8'))
    expect(fs.existsSync(path.join(web, 'favicon.svg'))).toBe(true)
    expect(fs.existsSync(path.join(web, 'assets/old.js'))).toBe(false)
    expect(fs.readFileSync(inRepo('npm-calls'), 'utf8').trim()).toBe('run build')
  })
})
