/**
 * crypto.randomUUID 只在安全上下文里可用，某些 WebView / 非 https 环境会缺失。
 * 缺了就退到时间戳 + 随机数，只要在当前会话内不冲突即可。
 */
export function newId(prefix = ''): string {
  const hasUuid =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
  const raw = hasUuid
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  return `${prefix}${raw}`
}
