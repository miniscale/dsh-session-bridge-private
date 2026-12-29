import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const UPSTREAM = 'https://github.com/heartmove/dsh-session-bridge.git'
const SHA = /^[0-9a-f]{40}$/

/** 禁用提交钩子和签名交互，所有引用作为独立参数传递，禁止拼接 shell。 */
function git(cwd, args) {
  return execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.hooksPath=', '-c', 'commit.gpgsign=false',
    '-c', 'user.name=upstream-sync', '-c', 'user.email=upstream-sync@users.noreply.github.com', ...args], {
    cwd, encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_REPLACE_OBJECTS: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim()
}

/** 只合并完整上游分支；本函数不执行候选代码，也不持有或使用推送令牌。 */
export function syncUpstream({ cwd = process.cwd(), url = UPSTREAM, expected } = {}) {
  if (git(cwd, ['status', '--porcelain'])) throw new Error('工作区不干净，拒绝同步')
  const base = git(cwd, ['rev-parse', 'HEAD'])
  if (expected) {
    for (const name of ['base', 'upstream', 'tree']) {
      if (!SHA.test(expected[name] ?? '')) throw new Error('无效的已验证提交参数：' + name)
    }
    if (expected.base !== base) throw new Error('基线已变化，拒绝发布')
  }
  git(cwd, ['fetch', '--no-tags', '--no-recurse-submodules', url, 'refs/heads/master'])
  const upstream = git(cwd, ['rev-parse', 'FETCH_HEAD'])
  if (expected && expected.upstream !== upstream) throw new Error('上游已变化，必须重新验证')
  const common = git(cwd, ['merge-base', base, upstream])
  if (common === upstream) return { changed: false, base, upstream, tree: git(cwd, ['rev-parse', 'HEAD^{tree}']) }
  const touched = git(cwd, ['diff', '--no-renames', '--name-only', '-z', common, upstream]).split(String.fromCharCode(0)).filter(Boolean)
  const controls = ['.github', 'maintenance', '.gitmodules', 'scripts/test-local-timers.mjs']
  const protectedPaths = touched.filter(p => controls.some(path => p === path || p.startsWith(path + '/')))
  if (protectedPaths.length) throw new Error('上游修改维护控制文件，需要人工审查：' + protectedPaths.join(', '))
  try {
    git(cwd, ['merge', '--no-ff', '--no-edit', '-m', 'chore: merge upstream ' + upstream, upstream])
  } catch (error) {
    // 冲突不跳过、不重排提交；仅恢复本轮合并，不重置或清理用户文件。
    try { git(cwd, ['merge', '--abort']) } catch { /* 合并可能尚未建立。 */ }
    throw new Error('上游不能干净合并，已停止且不会推送', { cause: error })
  }
  const tree = git(cwd, ['rev-parse', 'HEAD^{tree}'])
  // 再核对合并结果，保护本地控制文件不受 Git 自动重命名等间接影响。
  git(cwd, ['diff', '--quiet', base, tree, '--', ...controls])
  if (expected && expected.tree !== tree) throw new Error('候选树与测试结果不一致，拒绝发布')
  return { changed: true, base, upstream, tree }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const mode = process.argv[2]
  if (!['plan', 'publish'].includes(mode)) throw new Error('用法：node maintenance/sync-upstream.mjs plan|publish')
  const expected = mode === 'publish' ? { base: process.env.SYNC_BASE, upstream: process.env.SYNC_UPSTREAM, tree: process.env.SYNC_TREE } : undefined
  const result = syncUpstream({ expected })
  if (process.env.GITHUB_OUTPUT) {
    for (const [name, value] of Object.entries(result)) appendFileSync(process.env.GITHUB_OUTPUT, name + '=' + value + String.fromCharCode(10))
  }
  console.log(JSON.stringify(result))
}
