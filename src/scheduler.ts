/** 定时器跨版本适配：属性探测失败时使用原生定时器，由插件生命周期负责清理。 */
export interface TimerLike {
  setInterval(callback: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
  setTimeout(callback: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}
/** 安全探测上下文混入方法；新版 Cordis 的 getter 可能因未注入服务而抛错。 */
function methodOf(host: unknown, name: string): ((...args: unknown[]) => unknown) | undefined {
  try {
    const candidate = (host as Record<string, unknown> | null | undefined)?.[name]
    return typeof candidate === 'function' ? candidate.bind(host) : undefined
  } catch {
    return undefined
  }
}

/** 宿主定时器可能返回取消函数，不能把它传给原生 clearInterval。 */
export function timerOf(host: unknown): TimerLike {
  const setIntervalFn = methodOf(host, 'setInterval')
  const clearIntervalFn = methodOf(host, 'clearInterval')
  const setTimeoutFn = methodOf(host, 'setTimeout')
  const clearTimeoutFn = methodOf(host, 'clearTimeout')
  return {
    setInterval: (callback, ms) => setIntervalFn ? setIntervalFn(callback, ms) : globalThis.setInterval(callback, ms),
    clearInterval: (handle) => {
      if (typeof handle === 'function') handle()
      else if (setIntervalFn && clearIntervalFn) clearIntervalFn(handle)
      else globalThis.clearInterval(handle as ReturnType<typeof globalThis.setInterval>)
    },
    setTimeout: (callback, ms) => setTimeoutFn ? setTimeoutFn(callback, ms) : globalThis.setTimeout(callback, ms),
    clearTimeout: (handle) => {
      if (typeof handle === 'function') handle()
      else if (setTimeoutFn && clearTimeoutFn) clearTimeoutFn(handle)
      else globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>)
    },
  }
}
