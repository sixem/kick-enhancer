import { execFileSync, spawnSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { build } from 'vite'
import { checkExtension } from './check-extension.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
process.chdir(root)
const metadata = JSON.parse(readFileSync('package.json', 'utf8'))
const { version } = metadata
const args = process.argv.slice(2)
if (args.length === 1 && args[0] === '--help') {
  console.log('pnpm release              Check and package all targets')
  console.log(
    'pnpm build:extensions     Build just the Chrome and Firefox add-ons',
  )
  console.log(`Output: release/${version}/. No version changes or publishing.`)
  process.exit(0)
}
if (args.length && (args.length !== 1 || args[0] !== '--extensions-only')) {
  throw new Error('Usage: pnpm release [--extensions-only]')
}
if (
  !/^\d+\.\d+\.\d+$/.test(version) ||
  version
    .split('.')
    .some((part) => Number(part) > 65535 || String(Number(part)) !== part) ||
  version === '0.0.0'
) {
  throw new Error(
    'Expected a browser-compatible x.y.z version in package.json.',
  )
}
const extensionsOnly = args.length > 0
const destination = resolve('release', version)
const prefix = `kick-enhancer-${version}`
const icons = Object.fromEntries(
  [16, 32, 48, 128].map((size) => [size, `icons/${size}.png`]),
)

function manifest(browser) {
  const scope = { matches: ['https://kick.com/*'], run_at: 'document_start' }
  return {
    manifest_version: 3,
    name: 'KICK Enhancer',
    version,
    description: metadata.description,
    homepage_url: metadata.homepage.replace(/#readme$/, ''),
    icons,
    permissions: ['storage'],
    content_scripts: [
      { ...scope, js: ['page.js'], world: 'MAIN' },
      { ...scope, js: ['content.js'] },
    ],
    ...(browser === 'firefox'
      ? {
          browser_specific_settings: {
            gecko: {
              id: '{c3a48ab4-463c-44d3-b1d4-6f742a314184}',
              strict_min_version: '128.0',
              data_collection_permissions: { required: ['none'] },
            },
          },
        }
      : { minimum_chrome_version: '111' }),
  }
}

function run(script) {
  const result = spawnSync(
    process.execPath,
    [process.env.npm_execpath, 'run', script],
    { stdio: 'inherit' },
  )
  if (result.error) throw result.error
  if (result.status !== 0) {
    console.error(`Release stopped during pnpm ${script}.`)
    process.exit(result.status ?? 1)
  }
}

async function bundle(mode, filename) {
  const result = await build({ mode, logLevel: 'warn' })
  const output = [result].flat().flatMap((build) => build.output)
  const [chunk] = output
  if (
    output.length !== 1 ||
    chunk.type !== 'chunk' ||
    chunk.fileName !== filename ||
    chunk.imports.length ||
    chunk.dynamicImports.length
  ) {
    throw new Error(`Expected a self-contained ${filename} bundle.`)
  }
  return chunk.code
}

function archive(directory, filename, files) {
  // Create a fresh archive each time so removed files never survive a rebuild.
  const path = join(staging, filename)
  execFileSync('zip', ['-XqT', path, ...files.sort()], {
    cwd: directory,
    stdio: 'inherit',
  })
}

function packageBrowser(browser, page, content) {
  const directory = join(staging, browser)
  mkdirSync(join(directory, 'icons'), { recursive: true })
  for (const icon of Object.values(icons)) {
    copyFileSync(join('src/extension', icon), join(directory, icon))
  }
  writeFileSync(join(directory, 'page.js'), page)
  writeFileSync(join(directory, 'content.js'), content)
  writeFileSync(
    join(directory, 'manifest.json'),
    `${JSON.stringify(manifest(browser), null, 2)}\n`,
  )
  archive(directory, `${prefix}-${browser}.zip`, [
    'manifest.json',
    'page.js',
    'content.js',
    ...Object.values(icons),
  ])
}

console.log(
  `\nKICK Enhancer ${version}   •   ${extensionsOnly ? 'Browser add-ons' : 'Local release'}\n`,
)
for (const tool of ['zip', 'unzip']) {
  if (spawnSync(tool, ['-v'], { stdio: 'ignore' }).status !== 0) {
    console.error(
      `Missing ${tool}. Run the build in Linux or WSL with zip and unzip installed.`,
    )
    process.exit(1)
  }
}
run(extensionsOnly ? 'typecheck' : 'check')
if (!extensionsOnly) {
  run('build')
  run('build:greasyfork')
}

mkdirSync(destination, { recursive: true })
const staging = mkdtempSync(join(destination, '.build-'))
try {
  const page = await bundle('extension-page', 'page.js')
  const content = await bundle('extension', 'content.js')
  if (!content.includes('mux.js ') || !content.includes('Preact '))
    throw new Error('Missing third-party notices.')
  if (/createElement\(['"`]script['"`]\)/.test(content))
    throw new Error('Unexpected userscript injection in add-on.')
  for (const browser of ['chrome', 'firefox']) {
    await checkExtension(browser, page, content)
    packageBrowser(browser, page, content)
  }
  if (!extensionsOnly) {
    for (const [file, label] of [
      ['dist/kick-enhancer.user.js', 'github'],
      ['dist/greasyfork/kick-enhancer.user.js', 'greasyfork'],
    ]) {
      const text = readFileSync(file, 'utf8')
      if (/^\/\/ @version\s+(\S+)/m.exec(text)?.[1] !== version)
        throw new Error(`Version mismatch in ${file}`)
      copyFileSync(file, join(staging, `${prefix}-${label}.user.js`))
    }
    // Include rebuild inputs for Firefox review, separately from installable code.
    const sources = readdirSync('src', { recursive: true, withFileTypes: true })
      .filter(
        (entry) => entry.isFile() && /\.(?:tsx?|scss|js|png)$/.test(entry.name),
      )
      .map((entry) => join(entry.parentPath, entry.name))
    archive(root, `${prefix}-source.zip`, [
      'package.json',
      'pnpm-lock.yaml',
      'tsconfig.json',
      'vite.config.ts',
      'scripts/release.mjs',
      'scripts/check-extension.mjs',
      'README.md',
      'PRIVACY.md',
      ...sources,
    ])
  }
  const outputs = readdirSync(staging)
  for (const name of outputs) {
    const output = join(destination, name)
    if (name === 'chrome' || name === 'firefox')
      rmSync(output, { recursive: true, force: true })
    renameSync(join(staging, name), output)
  }
  console.log(`\nReady in ${destination}\n`)
  for (const name of outputs) console.log(`  ${name}`)
} finally {
  rmSync(staging, { recursive: true, force: true })
}
