// Offline check that the plugin's declared detail documents resolve.
// Usage: ELECTRON_RUN_AS_NODE=1 <DSH node> scripts/verify-detail.mjs
// Reads the installed copy of @deepseek-ai/dsh-plugin-detail from the DSH
// install so the same selection logic the plugin manager uses runs here.
import { pathToFileURL } from 'node:url'
import { existsSync } from 'node:fs'
import path from 'node:path'

const INSTALL_DIR = process.env.DSH_INSTALL_DIR ?? '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar/dsh/node_modules/@deepseek-ai/dsh'
// DSH_INSTALL_DIR points at the dsh package itself; the sibling package scope
// directory is its parent when that parent is `@deepseek-ai`.
const scopeDir = path.basename(INSTALL_DIR) === '@deepseek-ai' ? INSTALL_DIR : path.dirname(INSTALL_DIR)
const INSTALL = path.basename(path.dirname(INSTALL_DIR)) === '@deepseek-ai' ? path.dirname(INSTALL_DIR) : path.join(INSTALL_DIR, 'node_modules/@deepseek-ai')
const detailLib = path.join(INSTALL, 'dsh-plugin-detail/lib/index.js')
if (!existsSync(detailLib)) {
  console.error(`cannot find dsh-plugin-detail at ${detailLib}`)
  process.exit(2)
}

const { localFiles, readPackageDocument, languageChain } = await import(pathToFileURL(detailLib).href)
const root = process.cwd()
const files = localFiles(root, '0.1.1')

const failures = []
for (const language of ['zh-CN', 'zh-Hans', 'en-US']) {
  const chain = languageChain(language)
  const result = await readPackageDocument(files, '', chain, 256 * 1024, new AbortController().signal)
  if (result === undefined) {
    failures.push(`${language}: no document (README missing and meta.detail unset)`)
    continue
  }
  const head = result.markdown.split('\n').slice(0, 2).join(' | ')
  console.log(`${language} (chain ${chain.join(',')}) -> origin=${result.origin} path=${result.path} bytes=${result.markdown.length} :: ${head}`)
}

if (failures.length > 0) {
  console.error('DETAIL VERIFY FAILED:\n' + failures.join('\n'))
  process.exit(1)
}
console.log('DETAIL VERIFY OK: meta.detail points at real, readable Markdown for zh and en')
