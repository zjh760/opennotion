import { useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  KeyRound,
  Layers,
  Plug,
  Sparkles,
  WifiOff,
} from 'lucide-react'

import { Button } from '@/components/ui/button'
import InkField from './InkField'

interface Props {
  onDone: () => void
  onOpenSettings: () => void
}

interface Step {
  key: string
  eyebrow: string
  title: string
  body: string
  points?: { icon: typeof Layers; title: string; text: string }[]
  primary: string
  secondary: string
  onPrimary?: () => void
}

export default function Onboarding({ onDone, onOpenSettings }: Props) {
  const [index, setIndex] = useState(0)
  const [dir, setDir] = useState(1)

  const steps: Step[] = [
    {
      key: 'welcome',
      eyebrow: '欢迎',
      title: '一个第三方 Notion 客户端',
      body: '它不碰 Notion 的官方程序，也不替你保管数据。你的每次操作都会被翻译成 Notion 公开 API 的调用，内容仍然存在你自己的 Notion 里。',
      points: [
        {
          icon: Plug,
          title: '走公开 API',
          text: '只用官方开放给集成的接口，不逆向、不抓包。',
        },
        {
          icon: Layers,
          title: '先排队再写入',
          text: '每次编辑先变成意图，攒批合并后才发出去。',
        },
        {
          icon: WifiOff,
          title: '断网也能写',
          text: '没网时改动留在本地队列，联网后补上。',
        },
      ],
      primary: '开始',
      secondary: '跳过引导',
    },
    {
      key: 'connect',
      eyebrow: '第 1 步 · 连接',
      title: '接上你的工作区',
      body: '需要一个 Integration Token：新建集成 → 复制密钥 → 打开你要用的页面，右上角 ··· → 连接，选中这个集成。第三步不能省，集成默认看不到任何页面。',
      points: [
        {
          icon: KeyRound,
          title: '密钥只进系统钥匙串',
          text: '前端代码拿不到它，所有请求都由本地程序发起。',
        },
      ],
      primary: '打开连接设置',
      secondary: '先用演示数据',
      onPrimary: onOpenSettings,
    },
    {
      key: 'ai',
      eyebrow: '第 2 步 · AI',
      title: 'AI 是可选的',
      body: '不配置也能用：AI 会退回内置规则引擎，只认改短、扩写、删除三件事。要真模型，填一个 OpenAI 兼容的接口地址、模型名和密钥就行。',
      points: [
        {
          icon: Sparkles,
          title: 'AI 不直接改文档',
          text: '它只产出可预览的提案，你点「应用」才真正写入。',
        },
      ],
      primary: '去配置 AI',
      secondary: '以后再说',
      onPrimary: onOpenSettings,
    },
  ]

  const step = steps[index]
  const last = index === steps.length - 1

  const go = (next: number) => {
    setDir(next > index ? 1 : -1)
    setIndex(next)
  }

  const finish = () => onDone()

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-hidden bg-background">
      <InkField
        seed={20260102}
        className="pointer-events-none absolute inset-0 size-full opacity-70"
      />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-background/40 via-background/70 to-background" />

      <div className="relative flex w-full max-w-2xl flex-col gap-8 px-8">
        <div className="flex items-center gap-2">
          {steps.map((s, i) => (
            <span
              key={s.key}
              className={`h-1 rounded-full transition-all duration-500 ${
                i === index
                  ? 'w-10 bg-primary'
                  : i < index
                    ? 'w-4 bg-foreground/40'
                    : 'w-4 bg-foreground/12'
              }`}
            />
          ))}
        </div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={step.key}
            initial={{ opacity: 0, x: dir * 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: dir * -24 }}
            transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
            className="flex flex-col gap-6"
          >
            <div className="flex flex-col gap-3">
              <span className="text-xs tracking-[0.18em] text-muted-foreground uppercase">
                {step.eyebrow}
              </span>
              <h1 className="font-heading text-3xl leading-tight font-semibold tracking-tight text-foreground">
                {step.title}
              </h1>
              <p className="max-w-xl font-serif text-base leading-relaxed text-muted-foreground">
                {step.body}
              </p>
            </div>

            {step.points && (
              <ul className="stagger flex flex-col gap-3">
                {step.points.map((p, i) => {
                  const Icon = p.icon
                  return (
                    <li
                      key={p.title}
                      style={{ ['--i' as string]: i }}
                      className="flex items-start gap-3 rounded-lg border border-border/70 bg-card/70 px-4 py-3 backdrop-blur-xs"
                    >
                      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-primary/12 text-primary">
                        <Icon className="size-4" />
                      </span>
                      <span className="flex flex-col gap-0.5">
                        <span className="text-sm font-medium text-foreground">
                          {p.title}
                        </span>
                        <span className="text-sm text-muted-foreground">{p.text}</span>
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </motion.div>
        </AnimatePresence>

        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            {index > 0 && (
              <Button variant="ghost" onClick={() => go(index - 1)}>
                <ArrowLeft data-icon="inline-start" />
                上一步
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={finish}>
              {step.secondary}
            </Button>
            <Button
              onClick={() => {
                if (step.onPrimary) {
                  finish()
                  step.onPrimary()
                } else if (last) {
                  finish()
                } else {
                  go(index + 1)
                }
              }}
            >
              {last && !step.onPrimary ? <Check data-icon="inline-start" /> : null}
              {step.primary}
              {!last || step.onPrimary ? <ArrowRight data-icon="inline-end" /> : null}
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
