import type { Block, Intent } from '../types'
import { blockText, textRich } from './blocks'
import { newId } from './id'

export interface Proposal {
  id: string
  summary: string
  before: string
  after: string
  intent: Intent
}

export type AiResult = { kind: 'proposal'; proposal: Proposal } | { kind: 'reply'; text: string }

function shorten(text: string): string {
  const firstSentence = text.split(/(?<=[。！？!?])/)[0] ?? text
  const base = firstSentence.length > 4 ? firstSentence : text
  return base.length > 42 ? `${base.slice(0, 42)}…` : base
}

function expand(text: string): string {
  return `${text} 具体到执行层面，还需要确认边界条件和失败时的回退路径。`
}

/**
 * 本地规则引擎，**不是模型**。
 *
 * 存在的意义是先把「AI 产出意图 → 预览 → 用户确认 → 写入」这条链路跑通。
 * 接真模型时只需要把这里换成一次 tool-calling 请求，返回结构不变。
 */
export function propose(
  prompt: string,
  ctx: { pageTitle: string; target: Block | null },
): AiResult {
  const p = prompt.trim()
  const target = ctx.target

  if (!p) return { kind: 'reply', text: '说点什么吧。' }

  if (!target) {
    if (p.includes('总结') || p.includes('概括')) {
      return {
        kind: 'reply',
        text: `当前页面《${ctx.pageTitle}》。把光标放到某个块上再让我改，我可以生成带预览的修改。`,
      }
    }
    return {
      kind: 'reply',
      text: '先把光标放到一个块上，我才能针对它生成修改建议。',
    }
  }

  const before = blockText(target)

  if (/(改短|精简|简短|短一点)/.test(p)) {
    const shorter = shorten(before)
    if (shorter === before) {
      return { kind: 'reply', text: '这段已经够短了，没必要再压缩。' }
    }
    return {
      kind: 'proposal',
      proposal: {
        id: newId(),
        summary: '把这段改短',
        before,
        after: shorter,
        intent: { op: 'update_block', id: target.id, patch: { text: textRich(shorter) } },
      },
    }
  }

  if (/(扩写|展开|详细|补充)/.test(p)) {
    return {
      kind: 'proposal',
      proposal: {
        id: newId(),
        summary: '扩写这一段',
        before,
        after: expand(before),
        intent: { op: 'update_block', id: target.id, patch: { text: textRich(expand(before)) } },
      },
    }
  }

  if (/(删掉|删除|去掉)/.test(p)) {
    return {
      kind: 'proposal',
      proposal: {
        id: newId(),
        summary: '删除这个块',
        before,
        after: '（该块将被移除）',
        intent: { op: 'delete_blocks', ids: [target.id] },
      },
    }
  }

  return {
    kind: 'reply',
    text: `本地规则引擎只认这几条：改短、扩写、删除。接上真模型后这里就是自然语言。`,
  }
}
