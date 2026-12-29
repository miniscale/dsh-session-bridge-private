/** 独立验证定时器兼容层；只导入纯适配器，不加载插件或创建真实会话。 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { timerOf } from '../src/scheduler.ts'

/** 用同步替身记录原生路由，避免失败用例残留定时任务；由测试上下文自动还原全局方法。 */
function nativeProbe(t) {
  const calls = []
  const handles = {}
  for (const kind of ['Interval', 'Timeout']) {
    handles[kind] = Object.freeze({ native: kind })
    t.mock.method(globalThis, `set${kind}`, (callback, ms) => {
      calls.push([`set${kind}`, callback, ms])
      return handles[kind]
    })
    t.mock.method(globalThis, `clear${kind}`, handle => {
      calls.push([`clear${kind}`, handle])
    })
  }
  return { calls, handles }
}

/** 检查同一种定时器的原生设置与清理严格成对，句柄和回调不得被替换。 */
function assertNativePair(timer, kind, probe) {
  const callback = () => {}
  const handle = timer[`set${kind}`](callback, 73)
  assert.equal(handle, probe.handles[kind])
  timer[`clear${kind}`](handle)
  assert.deepEqual(probe.calls, [[`set${kind}`, callback, 73], [`clear${kind}`, handle]])
}

for (const kind of ['Interval', 'Timeout']) {
  const setter = `set${kind}`
  const clearer = `clear${kind}`

  test(`${kind}：缺失宿主时原生设置与清理成对`, t => {
    const probe = nativeProbe(t)
    assertNativePair(timerOf(undefined), kind, probe)
  })

  test(`${kind}：Cordis 四个 getter 均抛错时仍可回退并清理`, t => {
    const probe = nativeProbe(t)
    const host = {}
    const reads = []
    for (const key of ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout']) {
      Object.defineProperty(host, key, { get() {
        reads.push(key)
        throw new Error(`服务未注入：${key}`)
      } })
    }
    assertNativePair(timerOf(host), kind, probe)
    assert.deepEqual(reads.sort(), ['clearInterval', 'clearTimeout', 'setInterval', 'setTimeout'])
  })

  test(`${kind}：只有 clearer 时不得接管原生句柄`, t => {
    const probe = nativeProbe(t)
    const host = { [clearer]() { assert.fail('宿主 clearer 不得收到原生句柄') } }
    assertNativePair(timerOf(host), kind, probe)
  })

  test(`${kind}：setter getter 抛错时不混用可用的宿主 clearer`, t => {
    const probe = nativeProbe(t)
    const host = { [clearer]() { assert.fail('错误路径混用了宿主 clearer') } }
    Object.defineProperty(host, setter, { get() { throw new Error('缺失定时服务') } })
    assertNativePair(timerOf(host), kind, probe)
  })

  test(`${kind}：旧接口设置与清理保留宿主 this 和实参`, t => {
    const probe = nativeProbe(t)
    const callback = () => {}
    const handle = Object.freeze({ legacy: kind })
    const calls = []
    const host = {
      [setter](fn, ms) {
        assert.equal(this, host)
        calls.push(['set', fn, ms])
        return handle
      },
      [clearer](value) {
        assert.equal(this, host)
        calls.push(['clear', value])
      },
    }
    const timer = timerOf(host)
    assert.equal(timer[setter](callback, 91), handle)
    timer[clearer](handle)
    assert.deepEqual(calls, [['set', callback, 91], ['clear', handle]])
    assert.deepEqual(probe.calls, [])
  })

  test(`${kind}：只有 setter 且返回 disposer 时直接取消，不调用原生 clear`, t => {
    const probe = nativeProbe(t)
    let cancelled = 0
    const dispose = () => { cancelled++ }
    const host = { [setter]() { assert.equal(this, host); return dispose } }
    const timer = timerOf(host)
    const handle = timer[setter](() => {}, 101)
    assert.equal(handle, dispose)
    timer[clearer](handle)
    assert.equal(cancelled, 1)
    assert.deepEqual(probe.calls, [])
  })

  test(`${kind}：clearer getter 抛错不妨碍函数句柄取消`, t => {
    const probe = nativeProbe(t)
    let cancelled = 0
    const host = { [setter]() { return () => { cancelled++ } } }
    Object.defineProperty(host, clearer, { get() { throw new Error('clearer 已移除') } })
    const timer = timerOf(host)
    timer[clearer](timer[setter](() => {}, 29))
    assert.equal(cancelled, 1)
    assert.deepEqual(probe.calls, [])
  })

  test(`${kind}：函数句柄优先于宿主 clearer，取消异常不被吞掉`, t => {
    const probe = nativeProbe(t)
    const failure = new Error('取消失败')
    let cancelled = 0
    const host = {
      [setter]() { return () => { cancelled++; throw failure } },
      [clearer]() { assert.fail('函数句柄必须直接执行') },
    }
    const timer = timerOf(host)
    const handle = timer[setter](() => {}, 37)
    assert.throws(() => timer[clearer](handle), error => error === failure)
    assert.equal(cancelled, 1)
    assert.deepEqual(probe.calls, [])
  })

  test(`${kind}：宿主 setter 运行异常原样传播，不重复建立原生任务`, t => {
    const probe = nativeProbe(t)
    const failure = new Error('创建失败')
    const timer = timerOf({ [setter]() { throw failure } })
    assert.throws(() => timer[setter](() => {}, 23), error => error === failure)
    assert.deepEqual(probe.calls, [])
  })
}

test('真实原生句柄：回退后的 interval 和 timeout 均被清理且不触发回调', async t => {
  const timer = timerOf(null)
  let fired = 0
  // 立即取消后跨过多个触发周期，防止只验证替身而漏掉真实 Node 句柄不兼容。
  const interval = timer.setInterval(() => { fired++ }, 5)
  const timeout = timer.setTimeout(() => { fired++ }, 5)
  t.after(() => { clearInterval(interval); clearTimeout(timeout) })
  timer.clearInterval(interval)
  timer.clearTimeout(timeout)
  await delay(30)
  assert.equal(fired, 0)
})
