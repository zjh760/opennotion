import type { BlockKind } from '../types'

export interface ShortcutHit {
  kind: BlockKind
  /** 去掉前缀之后剩下的文本 */
  keep: string
}

/**
 * 行首 Markdown 快捷输入。按顺序匹配，长前缀必须排在短前缀前面。
 * 只在用户敲空格（或 ``` 的第三个反引号）时触发。
 */
export function matchShortcut(text: string): ShortcutHit | null {
  if (text.startsWith('### ')) return { kind: { type: 'heading_3' }, keep: text.slice(4) }
  if (text.startsWith('## ')) return { kind: { type: 'heading_2' }, keep: text.slice(3) }
  if (text.startsWith('# ')) return { kind: { type: 'heading_1' }, keep: text.slice(2) }
  if (text.startsWith('- ') || text.startsWith('* ') || text.startsWith('+ ')) {
    return { kind: { type: 'bulleted_list_item' }, keep: text.slice(2) }
  }
  if (/^\d+\.\s/.test(text)) {
    return { kind: { type: 'numbered_list_item' }, keep: text.replace(/^\d+\.\s/, '') }
  }
  if (/^\[ ?\]\s/.test(text)) {
    return { kind: { type: 'to_do', checked: false }, keep: text.replace(/^\[ ?\]\s/, '') }
  }
  if (text.startsWith('> ')) return { kind: { type: 'quote' }, keep: text.slice(2) }
  if (text === '```') return { kind: { type: 'code', language: 'plain text' }, keep: '' }
  return null
}
