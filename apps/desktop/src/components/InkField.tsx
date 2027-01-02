import { useEffect, useRef } from 'react'

/**
 * 纸纹沉降 —— 欢迎页的背景。
 *
 * 哲学：墨不是画上去的，是顺着纸的纹理流出来的。
 * 每一颗墨粒从随机位置出发，沿一个由三层正弦叠成的向量场前进，
 * 走过的路径以极低的不透明度累积成密度图。场本身完全由种子决定，
 * 所以同一个种子永远得到同一幅画；改种子就是换一张纸。
 *
 * 刻意不用 p5：这是应用里的一个界面，不是独立作品，
 * 少一个 1MB 的运行时对桌面端和后面的墨水屏都重要。
 *
 * 画完即停，不常驻 requestAnimationFrame。
 */

function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const PALETTE = [
  '20, 20, 19', // 墨
  '20, 20, 19',
  '20, 20, 19',
  '217, 119, 87', // 陶土橙
  '120, 140, 93', // 灰绿
  '106, 155, 204', // 雾蓝
]

interface Props {
  seed?: number
  className?: string
}

export default function InkField({ seed = 7, className }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let raf = 0
    let cancelled = false

    const draw = () => {
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const w = Math.max(1, Math.floor(rect.width * dpr))
      const h = Math.max(1, Math.floor(rect.height * dpr))
      canvas.width = w
      canvas.height = h
      ctx.clearRect(0, 0, w, h)

      const rand = mulberry32(seed)
      const p1 = rand() * 6.283
      const p2 = rand() * 6.283
      const p3 = rand() * 6.283
      const base = -0.35 + rand() * 0.7
      const f1 = 0.0021 + rand() * 0.0012
      const f2 = 0.0017 + rand() * 0.0011
      const f3 = 0.0009 + rand() * 0.0008

      const angleAt = (x: number, y: number) =>
        base +
        0.9 * Math.sin(x * f1 + p1) +
        0.8 * Math.cos(y * f2 + p2) +
        0.5 * Math.sin((x + y) * f3 + p3)

      const count = Math.round(170 * (w / 1400 + 0.4))
      const steps = 260

      const particle = () => {
        let x = rand() * w
        let y = rand() * h
        const color = PALETTE[Math.floor(rand() * PALETTE.length)]
        const alpha = 0.035 + rand() * 0.05
        const width = (0.6 + rand() * 1.4) * dpr
        ctx.strokeStyle = `rgba(${color}, ${alpha})`
        ctx.lineWidth = width
        ctx.beginPath()
        ctx.moveTo(x, y)
        for (let i = 0; i < steps; i++) {
          const a = angleAt(x, y)
          x += Math.cos(a) * 1.4 * dpr
          y += Math.sin(a) * 1.4 * dpr
          if (x < -20 || y < -20 || x > w + 20 || y > h + 20) break
          ctx.lineTo(x, y)
        }
        ctx.stroke()
      }

      if (reduced) {
        for (let i = 0; i < count; i++) particle()
        return
      }

      // 逐帧放墨，让它“沉”下来而不是一次性糊满
      let done = 0
      const perFrame = Math.max(4, Math.round(count / 70))
      const tick = () => {
        if (cancelled) return
        for (let i = 0; i < perFrame && done < count; i++, done++) particle()
        if (done < count) raf = requestAnimationFrame(tick)
      }
      raf = requestAnimationFrame(tick)
    }

    draw()

    const onResize = () => {
      cancelAnimationFrame(raf)
      draw()
    }
    window.addEventListener('resize', onResize)

    return () => {
      cancelled = true
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
    }
  }, [seed])

  return <canvas ref={ref} className={className} aria-hidden />
}
