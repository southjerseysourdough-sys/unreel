import { useEffect, useRef, type HTMLAttributes } from "react"

import { cn } from "@/lib/utils"

export type ScrollingWaveformProps = HTMLAttributes<HTMLDivElement> & {
  /** Pixels a second, to the left. */
  speed?: number
  barWidth?: number
  /** The shortest a bar can be. */
  barHeight?: number
  barGap?: number
  barRadius?: number
  /** A color the canvas can read, so not a `var()`. The theme's text color if left out. */
  barColor?: string
}

/** Made-up sound that comes in at the right edge and moves left. It starts out empty. */
export const ScrollingWaveform = ({
  speed = 50,
  barWidth = 4,
  barHeight: baseBarHeight = 4,
  barGap = 2,
  barRadius = 2,
  barColor,
  className,
  ...props
}: ScrollingWaveformProps) => {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const barsRef = useRef<Array<{ x: number; height: number }>>([])
  const seedRef = useRef(Math.random())

  useEffect(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return

    const resizeObserver = new ResizeObserver(() => {
      const rect = container.getBoundingClientRect()
      const dpr = window.devicePixelRatio || 1

      canvas.width = rect.width * dpr
      canvas.height = rect.height * dpr

      const ctx = canvas.getContext("2d")
      if (ctx) {
        ctx.scale(dpr, dpr)
      }
    })

    resizeObserver.observe(container)
    return () => resizeObserver.disconnect()
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const ctx = canvas.getContext("2d")
    if (!ctx) return

    let frame = 0
    let lastTime = 0
    let count = 0

    const animate = (currentTime: number) => {
      // A window that was hidden picks up where it left off.
      const deltaTime = lastTime
        ? Math.min(0.1, (currentTime - lastTime) / 1000)
        : 0
      lastTime = currentTime

      const rect = canvas.getBoundingClientRect()
      ctx.clearRect(0, 0, rect.width, rect.height)

      const computedBarColor =
        barColor ||
        getComputedStyle(canvas).getPropertyValue("--foreground") ||
        "#000"

      const step = barWidth + barGap
      for (const bar of barsRef.current) {
        bar.x -= speed * deltaTime
      }

      barsRef.current = barsRef.current.filter((bar) => bar.x + barWidth > 0)

      for (;;) {
        const lastBar = barsRef.current[barsRef.current.length - 1]
        if (lastBar && lastBar.x >= rect.width) break

        const seededRandom = (index: number) => {
          const x = Math.sin(seedRef.current * 10000 + index * 137.5) * 10000
          return x - Math.floor(x)
        }
        // Slow swells with some roughness on top, like the finished waveforms.
        const at = seedRef.current * 100 + count
        const wave1 = Math.sin(at * 0.31) * 0.24
        const wave2 = Math.cos(at * 0.13) * 0.16
        const randomComponent = seededRandom(count) * 0.24
        barsRef.current.push({
          x: lastBar ? lastBar.x + step : rect.width,
          height: Math.max(0.1, Math.min(1, 0.42 + wave1 + wave2 + randomComponent)),
        })
        count++
      }

      const centerY = rect.height / 2
      for (const bar of barsRef.current) {
        const barHeight = Math.max(baseBarHeight, bar.height * rect.height * 0.8)
        const y = centerY - barHeight / 2

        ctx.fillStyle = computedBarColor
        ctx.globalAlpha = 0.3 + bar.height * 0.7

        if (barRadius > 0) {
          ctx.beginPath()
          ctx.roundRect(bar.x, y, barWidth, barHeight, barRadius)
          ctx.fill()
        } else {
          ctx.fillRect(bar.x, y, barWidth, barHeight)
        }
      }

      ctx.globalAlpha = 1

      frame = requestAnimationFrame(animate)
    }

    frame = requestAnimationFrame(animate)

    return () => cancelAnimationFrame(frame)
  }, [speed, barWidth, baseBarHeight, barGap, barRadius, barColor])

  return (
    <div
      className={cn("relative overflow-hidden", className)}
      ref={containerRef}
      {...props}
    >
      <canvas className="absolute inset-0 size-full" ref={canvasRef} />
    </div>
  )
}
