"use client";

import Image from "next/image";
import {
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { cn } from "../cn";
import { Button } from "../ui/button";

type Point = [x: number, y: number];

type Frame = {
  shot: string;
  /** Where the cursor clicks to reach the next frame, in percent of the screenshot. */
  to: Point;
  /** Left out when the previous caption still applies. */
  caption?: string;
  /** A result: the camera moves in on it. `narrow` is the centre across on phones. */
  look?: { at: Point; narrow: number };
};

// The items of the app's sidebar, which take the cursor from one scene to the next.
const NAV: Record<string, Point> = {
  backlog: [9.4, 43.8],
  government: [9.4, 26.8],
  private: [9.4, 32.8],
  learn: [9.4, 54.7],
};

const SCENES: { tab: string; about: string; frames: Frame[] }[] = [
  {
    tab: "Backlog",
    about: "Openings you clip, or the scraper finds",
    frames: [
      {
        shot: "backlog-before",
        to: [84.9, 8.8],
        caption:
          "Jobs you clip, or the scraper finds, wait in the Backlog. Pick one and accept it.",
      },
      {
        shot: "backlog-after",
        to: [67.7, 41.8],
        caption: "It looks like a job you already track, so the app asks before adding it twice.",
        look: { at: [50, 50], narrow: 50 },
      },
      { shot: "backlog-before", to: NAV.government as Point },
    ],
  },
  {
    tab: "Government",
    about: "Checked by rules against your profile",
    frames: [
      {
        shot: "government-before",
        to: [26.5, 50],
        caption: "Every government job is checked against your profile. Open one.",
      },
      {
        shot: "government-after",
        to: NAV.private as Point,
        caption: "Age passes. The degree is not finished, so it says “Needs info”, never a pass.",
        look: { at: [54.7, 36], narrow: 41.5 },
      },
    ],
  },
  {
    tab: "Private",
    about: "Stages, last dates and fit scores",
    frames: [
      {
        shot: "private-before",
        to: [28, 46.1],
        caption: "Private jobs sit in their own track, with their stage and last date. Open one.",
      },
      {
        shot: "private-after",
        to: NAV.learn as Point,
        caption:
          "With AI on: a fit score, and the skills asked for with yours marked. Samples shown here.",
        look: { at: [54.7, 50], narrow: 41.5 },
      },
    ],
  },
  {
    tab: "Learn",
    about: "Your syllabus, ticked off and revised",
    frames: [
      {
        shot: "learn-list",
        to: [35.7, 41.1],
        caption:
          "Keep the syllabus you are preparing. Open a subject, and tick a topic once learnt.",
      },
      { shot: "learn-before", to: [24.2, 71.6] },
      {
        shot: "learn-after",
        to: NAV.backlog as Point,
        caption: "Progress updates, and the topic comes back for revision the next day.",
        look: { at: [54.7, 45], narrow: 41.5 },
      },
    ],
  },
];

const FRAMES = SCENES.flatMap((scene, index) => scene.frames.map((f) => ({ ...f, scene: index })));
const SHOTS = [...new Set(FRAMES.map((frame) => frame.shot))];
const RESULT_MS = 2800;
const MOVE_MS = 850;
const CLICK_MS = 250;
const EASE_MS = 180;

const clamp = (value: number) => Math.min(1, Math.max(0, value));

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  return reduced;
}

function Shot({ name, alt }: { name: string; alt: string }) {
  return (["light", "dark"] as const).map((theme) => (
    <Image
      key={theme}
      src={`/landing/${name}-${theme}.png`}
      alt={alt}
      width={1728}
      height={1080}
      unoptimized
      className={cn(
        "absolute inset-0 size-full",
        theme === "light" ? "dark:hidden" : "hidden dark:block",
      )}
    />
  ));
}

// Regions of the dashboard screenshot in its own pixels, so each one lands exactly where it was
// cut from. `lift` is how high it starts above the screen, `late` how long it waits.
// They land from the bottom up, so no piece drops behind the one below it.
const PIECES = [
  { x: 0, y: 0, w: 327, h: 1080, lift: 5, late: 0 },
  { x: 370, y: 900, w: 745, h: 180, lift: 4, late: 0 },
  { x: 382, y: 661, w: 721, h: 193, lift: 8, late: 0.06 },
  { x: 382, y: 535, w: 721, h: 110, lift: 10, late: 0.12 },
  { x: 382, y: 404, w: 721, h: 114, lift: 12.5, late: 0.18 },
  { x: 382, y: 277, w: 721, h: 112, lift: 15, late: 0.24 },
  { x: 370, y: 30, w: 745, h: 235, lift: 17, late: 0.32 },
  { x: 1140, y: 204, w: 550, h: 446, lift: 13, late: 0.2 },
];

const percent = (value: number) => `${value * 100}%`;

function Piece({ x, y, w, h, lift, late }: (typeof PIECES)[number]) {
  const box = { left: x / 1728, top: y / 1080, width: w / 1728, height: h / 1080 };
  return (
    <div
      aria-hidden="true"
      className="piece"
      style={
        {
          left: percent(box.left),
          top: percent(box.top),
          width: percent(box.width),
          height: percent(box.height),
          "--lift": `${lift}cqw`,
          "--late": late,
        } as CSSProperties
      }
    >
      <div className="absolute inset-0 overflow-hidden">
        <div
          className="absolute"
          style={{
            left: percent(-x / w),
            top: percent(-y / h),
            width: percent(1728 / w),
            height: percent(1080 / h),
          }}
        >
          <Shot name="dashboard" alt="" />
        </div>
      </div>
    </div>
  );
}

/** The headline, with the dashboard coming together under it as the visitor scrolls. */
export function Assembly({ children }: { children: ReactNode }) {
  const section = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: 0, y: 0 });
  const wake = useRef(() => {});

  // Follows the scroll position and the pointer with an ease, and sleeps once it has caught up.
  useEffect(() => {
    const element = section.current;
    if (!element) return;
    let frame = 0;
    let last = 0;
    let shown: number[] | undefined;

    const target = () => {
      const top = element.getBoundingClientRect().top;
      // Apart when the page opens, whatever the window's height, and together while still pinned.
      const start = Math.min(innerHeight * 0.8, top + scrollY);
      const hold = Math.max(0, element.offsetHeight - innerHeight) * 0.6;
      const end = hold > 0 ? -hold : Math.min(innerHeight * 0.25, start - innerHeight * 0.3);
      return [clamp((start - top) / (start - end)), pointer.current.x, pointer.current.y];
    };
    const step = (time: number) => {
      const goal = target();
      const share = 1 - Math.exp(-(time - last) / EASE_MS);
      last = time;
      const next = (shown ?? goal).map((value, i) => {
        const gap = (goal[i] as number) - value;
        return Math.abs(gap) < 0.0005 ? (goal[i] as number) : value + gap * share;
      });
      shown = next;
      for (const [i, name] of ["--p", "--mx", "--my"].entries())
        element.style.setProperty(name, String(next[i]));
      const moving = next.some((value, i) => value !== goal[i]);
      element.toggleAttribute("data-moving", moving);
      frame = moving ? requestAnimationFrame(step) : 0;
    };
    const start = () => {
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(step);
    };
    wake.current = start;
    start();
    addEventListener("scroll", start, { passive: true });
    addEventListener("resize", start);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("scroll", start);
      removeEventListener("resize", start);
    };
  }, []);

  function tilt(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== "mouse") return;
    const box = event.currentTarget.getBoundingClientRect();
    pointer.current = {
      x: (event.clientX - box.left) / box.width - 0.5,
      y: (event.clientY - box.top) / box.height - 0.5,
    };
    wake.current();
  }

  function level() {
    pointer.current = { x: 0, y: 0 };
    wake.current();
  }

  return (
    <>
      {children}
      <div ref={section} className="assembly">
        <div className="assembly-pin">
          <div className="stage" onPointerMove={tilt} onPointerLeave={level}>
            <div className="rig">
              <div className="screen">
                <Shot
                  name="dashboard"
                  alt="The dashboard: reminders, closing dates and the stage of each application."
                />
              </div>
              {PIECES.map((piece) => (
                <Piece key={`${piece.x}-${piece.y}`} {...piece} />
              ))}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

/** "How it works": a cursor plays through the real screens on its own clock, not the scroll's. */
export function Tour({ heading }: { heading: ReactNode }) {
  const screen = useRef<HTMLDivElement>(null);
  // `from` is the screen that was showing, which the new one fades in over.
  const [at, setAt] = useState<{ step: number; phase: "read" | "move" | "click"; from?: string }>({
    step: 0,
    phase: "read",
  });
  // A picked tab plays once and then waits, so it does not run away from the reader.
  const [mode, setMode] = useState<"loop" | "once" | "paused">("loop");
  const [visible, setVisible] = useState(false);
  const still = useReducedMotion();
  const { step, phase } = at;

  useEffect(() => {
    if (!screen.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry?.isIntersecting ?? false),
      { threshold: 0.5 },
    );
    observer.observe(screen.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (still || !visible || mode === "paused") return;
    const frame = FRAMES[step] as (typeof FRAMES)[number];
    let stopped = false;
    async function advance() {
      if (phase === "read") {
        if (mode === "once" && frame.look) setMode("paused");
        else setAt((now) => ({ ...now, phase: "move" }));
      } else if (phase === "move") {
        setAt((now) => ({ ...now, phase: "click" }));
      } else {
        const next = (step + 1) % FRAMES.length;
        // A slow connection waits here instead of fading to an empty window.
        const images = screen.current?.querySelectorAll<HTMLImageElement>(
          `[data-shot="${FRAMES[next]?.shot}"] img`,
        );
        const image = [...(images ?? [])].find((item) => item.offsetWidth > 0);
        await image?.decode().catch(() => {});
        if (!stopped) setAt({ step: next, phase: "read", from: frame.shot });
      }
    }
    const read = frame.look ? RESULT_MS : frame.caption ? 1700 : 350;
    const timer = setTimeout(advance, { read, move: MOVE_MS, click: CLICK_MS }[phase]);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [step, phase, mode, visible, still]);

  const current = FRAMES[step] as (typeof FRAMES)[number];
  const index = still
    ? FRAMES.findIndex((frame) => frame.scene === current.scene && frame.look)
    : step;
  const frame = FRAMES[index] as (typeof FRAMES)[number];
  const previous = FRAMES.at(index - 1) as (typeof FRAMES)[number];
  const look = phase === "read" || still ? frame.look : undefined;
  const [x, y] = look?.at ?? frame.to;
  const cursor = phase === "read" ? previous.to : frame.to;
  const caption = FRAMES.slice(0, index + 1).findLast((item) => item.caption)?.caption;

  function pick(scene: number) {
    setAt({
      step: FRAMES.findIndex((item) => item.scene === scene),
      phase: "read",
      from: frame.shot,
    });
    setMode("once");
  }

  return (
    <section id="how" aria-labelledby="how-heading" className="tour">
      <div className="tour-heading">{heading}</div>
      <div className="tour-tabs">
        {SCENES.map((item, i) => (
          <button
            key={item.tab}
            type="button"
            aria-pressed={i === frame.scene}
            onClick={() => pick(i)}
            className={cn(
              "transition-ui min-h-11 cursor-pointer border px-4 text-left lg:border-0 lg:border-l-3 lg:py-2.5",
              i === frame.scene
                ? "border-ink bg-ink text-bg lg:bg-transparent lg:text-ink"
                : "border-ink-3 text-ink-2 hover:text-ink lg:border-line",
            )}
          >
            <span className="block text-brand font-bold">{item.tab}</span>
            <span className="hidden text-table lg:block">{item.about}</span>
          </button>
        ))}
      </div>
      <div className="tour-player border border-ink bg-surface">
        <div ref={screen} className="window">
          <div
            className="camera"
            style={
              {
                "--x": x / 100,
                "--narrow": (look?.narrow ?? x) / 100,
                "--y": y / 100,
                "--zoom": look ? 1.4 : 1,
              } as CSSProperties
            }
          >
            {SHOTS.map((shot) => (
              <div
                key={shot}
                data-shot={shot}
                aria-hidden={shot !== frame.shot}
                className={cn(
                  "shot",
                  shot === frame.shot ? "shot-on" : shot === at.from && "shot-under",
                )}
              >
                <Shot name={shot} alt={`${SCENES[frame.scene]?.tab} screen`} />
              </div>
            ))}
            {!still && (
              <div
                aria-hidden="true"
                className="cursor"
                style={{ transform: `translate(${cursor[0]}%, ${cursor[1]}%)` }}
              >
                {phase === "click" && <span className="ripple" />}
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  className={cn("pointer drop-shadow-md", phase === "click" && "scale-85")}
                >
                  <path
                    d="M4 2l15 11h-7.2l4 7.6-3.2 1.6-3.9-7.7L4 19z"
                    className="fill-accent stroke-on-accent"
                    strokeWidth="1.5"
                  />
                </svg>
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center justify-between gap-6 border-t border-ink px-4 py-3 md:px-5">
          <p className="grid min-h-[4lh] content-center text-brand sm:min-h-[2lh]">
            <span key={caption} className="animate-rise block text-pretty">
              {caption}
            </span>
          </p>
          {!still && (
            <Button
              className="w-20 shrink-0"
              onClick={() => setMode(mode === "paused" ? "loop" : "paused")}
            >
              {mode === "paused" ? "Play" : "Pause"}
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
