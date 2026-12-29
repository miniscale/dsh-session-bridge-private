import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { syncUpstream } from './sync-upstream.mjs'

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'core.hooksPath=', '-c', 'commit.gpgsign=false',
    '-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', ...args],
    { cwd, encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}
function commit(cwd, path, text) {
  mkdirSync(dirname(join(cwd, path)), { recursive: true })
  writeFileSync(join(cwd, path), text)
  git(cwd, 'add', '--', path)
  git(cwd, 'commit', '-m', 'fixture change')
}
/** 所有合并仅发生在本轮临时仓库，绝不接触维护仓库或联网。 */
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'bridge-sync-test-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const upstream = join(root, 'upstream')
  const local = join(root, 'local')
  mkdirSync(upstream)
  git(upstream, 'init', '-b', 'master')
  commit(upstream, 'shared.txt', 'initial\n')
  git(root, 'clone', '--no-hardlinks', upstream, local)
  return { root, upstream, local }
}

test('没有新提交时不创建提交', t => {
  const { upstream, local } = fixture(t)
  const before = git(local, 'rev-parse', 'HEAD')
  const result = syncUpstream({ cwd: local, url: upstream })
  assert.equal(result.changed, false)
  assert.equal(git(local, 'rev-parse', 'HEAD'), before)
})
test('无冲突时保留私有修复并合并完整上游历史', t => {
  const { upstream, local } = fixture(t)
  commit(local, 'private.txt', 'local fix\n')
  const base = git(local, 'rev-parse', 'HEAD')
  commit(upstream, 'feature.txt', 'first\n')
  commit(upstream, 'other.txt', 'dependent\n')
  const result = syncUpstream({ cwd: local, url: upstream })
  assert.equal(result.changed, true)
  assert.equal(readFileSync(join(local, 'private.txt'), 'utf8'), 'local fix\n')
  assert.equal(git(local, 'rev-parse', 'HEAD^1'), base)
  assert.equal(git(local, 'rev-parse', 'HEAD^2'), result.upstream)
  assert.equal(readFileSync(join(local, 'other.txt'), 'utf8'), 'dependent\n')
})
test('文本冲突时终止并撤销本轮合并', t => {
  const { upstream, local } = fixture(t)
  commit(local, 'shared.txt', 'private\n')
  const before = git(local, 'rev-parse', 'HEAD')
  commit(upstream, 'shared.txt', 'upstream\n')
  assert.throws(() => syncUpstream({ cwd: local, url: upstream }), /不能干净合并/)
  assert.equal(git(local, 'rev-parse', 'HEAD'), before)
  assert.equal(git(local, 'status', '--porcelain'), '')
})
for (const path of ['.github/workflows/injected.yml', 'maintenance/sync-upstream.mjs', '.gitmodules', 'scripts/test-local-timers.mjs']) {
  test('控制路径需人工审查：' + path, t => {
    const { upstream, local } = fixture(t)
    commit(upstream, path, 'changed\n')
    const before = git(local, 'rev-parse', 'HEAD')
    assert.throws(() => syncUpstream({ cwd: local, url: upstream }), /需要人工审查/)
    assert.equal(git(local, 'rev-parse', 'HEAD'), before)
  })
}
test('工作区不干净时拒绝合并', t => {
  const { upstream, local } = fixture(t)
  writeFileSync(join(local, 'untracked.txt'), 'keep')
  assert.throws(() => syncUpstream({ cwd: local, url: upstream }), /工作区不干净/)
  assert.equal(readFileSync(join(local, 'untracked.txt'), 'utf8'), 'keep')
})
test('发布阶段在新副本重建相同已验证树', t => {
  const { root, upstream, local } = fixture(t)
  commit(local, 'private.txt', 'fix\n')
  const publisher = join(root, 'publisher')
  git(root, 'clone', '--no-hardlinks', local, publisher)
  commit(upstream, 'feature.txt', 'new\n')
  const planned = syncUpstream({ cwd: local, url: upstream })
  const actual = syncUpstream({ cwd: publisher, url: upstream, expected: planned })
  assert.equal(actual.tree, planned.tree)
})
test('发布时上游变化必须重新验证', t => {
  const { root, upstream, local } = fixture(t)
  const publisher = join(root, 'publisher')
  git(root, 'clone', '--no-hardlinks', local, publisher)
  commit(upstream, 'feature.txt', 'new\n')
  const planned = syncUpstream({ cwd: local, url: upstream })
  commit(upstream, 'second.txt', 'newer\n')
  assert.throws(() => syncUpstream({ cwd: publisher, url: upstream, expected: planned }), /上游已变化/)
})
test('候选树不匹配时拒绝发布', t => {
  const { root, upstream, local } = fixture(t)
  const publisher = join(root, 'publisher')
  git(root, 'clone', '--no-hardlinks', local, publisher)
  commit(upstream, 'feature.txt', 'new\n')
  const planned = syncUpstream({ cwd: local, url: upstream })
  assert.throws(() => syncUpstream({ cwd: publisher, url: upstream, expected: { ...planned, tree: '0'.repeat(40) } }), /候选树/)
})
test('拒绝无效基线参数与发生变化的本地基线', t => {
  const { upstream, local } = fixture(t)
  assert.throws(() => syncUpstream({ cwd: local, url: upstream, expected: {} }), /无效/)
  assert.throws(() => syncUpstream({ cwd: local, url: upstream, expected: { base: '0'.repeat(40), upstream: '1'.repeat(40), tree: '2'.repeat(40) } }), /基线已变化/)
})
test('工作流只在验证成功后写入，写入作业不执行候选依赖', () => {
  const workflow = readFileSync(new URL('../.github/workflows/upstream-sync.yml', import.meta.url), 'utf8')
  const validate = workflow.split('  validate:')[1].split('  publish:')[0]
  const publisher = workflow.split('  publish:')[1].split('  notify:')[0]
  assert.ok(publisher.includes("needs.validate.result == 'success'"))
  assert.ok(publisher.includes('ref: ${{ github.sha }}'))
  for (const forbidden of ['contents: write', 'secrets.', 'GH_TOKEN:']) assert.ok(!validate.includes(forbidden))
  for (const forbidden of ['run: pnpm', 'pnpm install', 'pnpm test', 'pnpm build']) assert.ok(!publisher.includes(forbidden))
  assert.ok(publisher.includes('push origin HEAD:refs/heads/master'))
  assert.doesNotMatch(publisher, /--force/)
  assert.ok(publisher.indexOf('SYNC_TREE:') < publisher.indexOf('GH_TOKEN:'))
})
