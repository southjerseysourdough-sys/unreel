import { type ComponentPropsWithoutRef } from "react"

import { cn } from "@/lib/utils"

interface MarqueeProps extends ComponentPropsWithoutRef<"div"> {
  /**
   * Number of times to repeat the content
   * @default 4
   */
  repeat?: number
}

/** Runs its children to the left, forever. `--duration` is the time one copy takes to pass. */
export function Marquee({
  className,
  children,
  repeat = 4,
  ...props
}: MarqueeProps) {
  const repeatCount = Math.max(0, Math.floor(repeat))

  return (
    <div
      {...props}
      className={cn(
        "flex flex-row gap-(--gap) overflow-hidden [--duration:40s] [--gap:0px]",
        className
      )}
    >
      {Array.from({ length: repeatCount }, (_, i) => (
        <div
          key={i}
          aria-hidden={i > 0 || undefined}
          className="flex shrink-0 animate-marquee flex-row justify-around gap-(--gap) motion-reduce:animate-none"
        >
          {children}
        </div>
      ))}
    </div>
  )
}
