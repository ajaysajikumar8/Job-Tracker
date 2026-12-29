import type { Metadata } from "next";
import { Fraunces, Instrument_Sans } from "next/font/google";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { REPO, SITE_URL } from "../../demo";
import { cn } from "../cn";
import { ThemeToggle } from "../shell/theme-toggle";
import { Button } from "../ui/button";
import { Assembly, Tour } from "./showcase";
import "./landing.css";

// The page has its own type, so it does not repeat what the screenshots already show.
const display = Fraunces({
  subsets: ["latin"],
  axes: ["opsz", "SOFT"],
  display: "swap",
  variable: "--font-fraunces",
});
const body = Instrument_Sans({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-instrument",
});
const fonts = {
  "--fd": "var(--font-fraunces), Georgia, serif",
  "--fb": 'var(--font-instrument), "Segoe UI", sans-serif',
} as CSSProperties;

const AUTHOR = { name: "Ajay Sajikumar", url: "https://ajay-sajikumar.vercel.app/" };

const siteName = "Job Application Tracker";
const title = "Job Application Tracker for Government and Private Jobs";
const description =
  "Free, open-source job tracker for government (India) and private jobs: eligibility checks, last-date reminders, application stages and a study plan.";
const keywords = [
  "job application tracker",
  "government job tracker",
  "job eligibility checker",
  "government job eligibility India",
  "job application deadline reminder",
  "open source job tracker",
  "self-hosted job tracker",
  "job search organizer",
];

export const landingMetadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title,
  description,
  keywords,
  authors: [AUTHOR],
  creator: AUTHOR.name,
  alternates: { canonical: "/" },
  openGraph: {
    title,
    description,
    siteName,
    type: "website",
    url: "/",
    images: "/landing/social.png",
  },
  twitter: { card: "summary_large_image" },
};

// In the order of the tour: find a job, decide, keep track, prepare.
const FEATURES: [string, [string, string][]][] = [
  [
    "Find",
    [
      [
        "Browser clipper for Chrome",
        "Reads the job page you are on, including LinkedIn and Naukri, and sends it to the Backlog. If the app is off, the clip waits and is sent later.",
      ],
      [
        "Daily job scraper",
        "Off until you turn it on. Looks in FreeJobAlert for your keywords, and in Himalayas and Technopark if you choose them, once a day or when you press Check now.",
      ],
    ],
  ],
  [
    "Decide",
    [
      [
        "Your verdict, when the rules are not enough",
        "Override an eligibility result with a written reason. Fit scores only rank jobs against each other; they are not percentages or promises.",
      ],
      [
        "Vacancies by category",
        "Copy the seat table from the notification and see the seats for your category, with a warning when the total does not add up.",
      ],
    ],
  ],
  [
    "Track",
    [
      [
        "Every stage, with its history",
        "Discovered, Applied, Assessment, Interview, Offer or Rejected, with recruiter details, follow-up reminders and a re-apply chain for roles you try again.",
      ],
      [
        "A dashboard that puts deadlines first",
        "What needs attention, what closes next, where each application stands and your best match.",
      ],
    ],
  ],
  [
    "Prepare",
    [
      [
        "Study plan and revision",
        "Start from a GATE CS or General Aptitude template, or build your own. Revisions come back after 1, 3, 7 and then every 21 days.",
      ],
      [
        "Preparedness score",
        "For a government job, see how much of the syllabus you have covered and revised, and your weakest topics.",
      ],
      [
        "Next skill to learn",
        "Built from the focus skills you pick after a rejection and, with AI on, from what your open jobs ask for.",
      ],
    ],
  ],
];

const PRIVACY = [
  [
    "Encrypted, with your key",
    "In the full app, the database and every backup are encrypted with a recovery key that only you hold. Lose the key and nobody can recover the data, so keep a copy in a password manager.",
  ],
  [
    "No account, no server of ours",
    "The full app answers only on your own computer. It has no login yet, so do not expose it to a network.",
  ],
  [
    "Nothing leaves unless you connect it",
    "The scraper visits the sources you choose (Himalayas is also sent your keywords), and a cloud AI provider receives job text. Your profile is sent to it only if you allow that separately.",
  ],
  [
    "Backups in one file",
    "Back up everything on demand, or weekly into a folder you choose, and restore it on another computer.",
  ],
];

const HELP = [
  [
    "Add a syllabus",
    "One JSON file with topic names from an official syllabus, plus one line to list it.",
    `${REPO}/tree/main/apps/web/src/syllabus/templates`,
  ],
  [
    "Add a job source",
    "Teach the scraper another site, within the politeness rules.",
    `${REPO}/tree/main/apps/web/src/scraper`,
  ],
  [
    "Improve the clipper",
    "Add a reader for a job site you use, or help bring it to Firefox.",
    `${REPO}/tree/main/apps/extension/src/extract`,
  ],
  [
    "Report a problem or suggest an idea",
    "A wrong field, a confusing screen or a missing feature all count.",
    `${REPO}/issues`,
  ],
];

const FAQ = [
  [
    "Is it really free?",
    "Yes. There is no paid tier and no account. It is AGPL-3.0 licensed: you can use and change it, and if you share a changed version or run it for others, you must publish your source.",
  ],
  [
    "Do I need AI?",
    "No. Everything works without it. If you want fit scores and skill reading, use a local Ollama model or your own API key.",
  ],
  [
    "Can AI decide that I am eligible?",
    "No. Eligibility is plain rules applied to the criteria you enter. Missing information shows as “Needs info”, never as a pass.",
  ],
  [
    "Can I use it on my phone?",
    "The browser version on the public site works on a phone. The full app runs on your computer and is designed for a desktop screen.",
  ],
  [
    "Is there a hosted version with sign-up?",
    "There is no sign-up. The public site has a smaller browser version that keeps your entries on your own device, without sync, and a read-only demo of the full app.",
  ],
  [
    "What does it need to run?",
    "The browser version needs only a browser. The full app needs Node.js 22.12 or newer and pnpm 10. The clipper needs Chrome and is loaded as an unpacked extension. There is no Docker image yet.",
  ],
];

const linkClass = "font-semibold text-ink underline underline-offset-4";
const navClass = "font-semibold text-ink underline-offset-4 hover:underline";
const headingClass = "font-display text-title font-semibold tracking-[-0.02em] md:text-display";

const pageClass = "mx-auto w-full max-w-7xl px-4 md:px-10";

const author = { "@id": `${AUTHOR.url}#person` };
const structuredData = JSON.stringify({
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "Person", ...author, ...AUTHOR },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: `${SITE_URL}/`,
      name: siteName,
      alternateName: "Job Tracker",
      inLanguage: "en",
      author,
    },
    {
      "@type": "SoftwareApplication",
      "@id": `${SITE_URL}/#app`,
      url: `${SITE_URL}/`,
      name: siteName,
      description,
      keywords: keywords.join(", "),
      featureList: FEATURES.flatMap(([, items]) => items.map(([name]) => name)),
      isAccessibleForFree: true,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Any, with Node.js 22.12 or newer",
      image: `${SITE_URL}/landing/social.png`,
      offers: { "@type": "Offer", price: 0, priceCurrency: "USD" },
      license: `${REPO}/blob/main/LICENSE`,
      sameAs: REPO,
      author,
    },
  ],
});

/** A heading and its introduction on the left, the content on the right. */
function Section({
  id,
  title,
  intro,
  className,
  children,
}: {
  id: string;
  title: string;
  intro?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-heading`} className={cn("py-16 md:py-24", className)}>
      <div className={cn(pageClass, "grid gap-x-16 gap-y-8 lg:grid-cols-[5fr_8fr]")}>
        <div className="arrive">
          <h2 id={`${id}-heading`} className={cn(headingClass, "text-balance")}>
            {title}
          </h2>
          {intro && <div className="mt-4 max-w-md text-body text-ink-2">{intro}</div>}
        </div>
        <div className="min-w-0">{children}</div>
      </div>
    </section>
  );
}

function OpenButton({ demo, quiet }: { demo: boolean; quiet?: boolean }) {
  return (
    <Button asChild variant={quiet ? "default" : "accent"}>
      <Link href="/dashboard">{demo ? "Open the live demo" : "Open your dashboard"}</Link>
    </Button>
  );
}

/** The product page: `/` in the public demo and `/about` everywhere. */
export function Landing({ demo }: { demo: boolean }) {
  return (
    <div style={fonts} className={`${display.variable} ${body.variable} font-body`}>
      <script type="application/ld+json">{structuredData}</script>
      <div className={pageClass}>
        <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4">
          <div className="flex items-center gap-2.5">
            <span
              aria-hidden="true"
              className="grid size-6 place-items-center rounded-nav bg-ink dark:bg-accent"
            >
              <span className="size-2 bg-accent dark:bg-on-accent" />
            </span>
            {/* The logo keeps the app's font, not this page's heading font. */}
            <span className="font-[family-name:var(--font-bricolage)] text-brand font-extrabold tracking-[-0.02em]">
              Job Tracker
            </span>
          </div>
          <nav aria-label="Page" className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <a href="#how" className={navClass}>
              How it works
            </a>
            <a href="#install" className={navClass}>
              Run it
            </a>
            <a href="#contribute" className={navClass}>
              Contribute
            </a>
            <a href={REPO} className={navClass}>
              GitHub
            </a>
            <ThemeToggle />
          </nav>
        </header>
      </div>

      <main>
        <Assembly>
          <div className={cn(pageClass, "pt-12 text-center md:pt-24")}>
            <h1 className="mx-auto max-w-5xl font-display text-hero font-semibold tracking-[-0.02em] text-balance">
              Know which jobs you can apply for, and keep every last date in view.
            </h1>
            <p className="mx-auto mt-7 max-w-2xl text-brand leading-relaxed text-balance text-ink-2">
              A free, open-source tracker for government and private job applications.{" "}
              {demo
                ? "Use a smaller version in your browser, or run the full app on your own computer."
                : "It runs on your own computer, and your data stays in an encrypted file you control."}
            </p>
            <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
              {/* A full page load, so nothing of this page stays behind on that one (ADR 0021). */}
              {demo && (
                <Button asChild variant="accent">
                  <a href="/app">Use it in your browser</a>
                </Button>
              )}
              <OpenButton demo={demo} quiet={demo} />
              <Button asChild>
                <a href={REPO}>View the code on GitHub</a>
              </Button>
            </div>
            {demo && (
              <p className="mx-auto mt-5 max-w-2xl text-small text-ink-3">
                No sign-up. The browser version saves only on your device: there is no sync between
                devices, it is not encrypted on the device, clearing browser data deletes it, and
                Safari may delete it after 7 days unused unless added to the Home Screen. The demo
                is read-only, with invented data.
              </p>
            )}
          </div>
        </Assembly>

        <Tour
          heading={
            <>
              <h2 id="how-heading" className={headingClass}>
                How it works
              </h2>
              <p className="mt-3 max-w-md text-body text-pretty text-ink-2">
                Four real screens, with invented data. Pick one to see what it does.
              </p>
            </>
          }
        />

        <section
          id="features"
          aria-labelledby="features-heading"
          className={cn(pageClass, "pt-8 pb-16 md:pb-24")}
        >
          <h2 id="features-heading" className={cn(headingClass, "arrive")}>
            From finding a job to being ready for it
          </h2>
          {FEATURES.map(([group, items]) => (
            <div
              key={group}
              className="arrive mt-8 grid gap-x-12 gap-y-5 border-t border-ink pt-5 lg:grid-cols-[1fr_4fr]"
            >
              <h3 className="font-display text-title font-semibold">{group}</h3>
              <dl
                className={cn(
                  "m-0 grid gap-x-10 gap-y-6",
                  items.length === 3 ? "md:grid-cols-3" : "md:grid-cols-2",
                )}
              >
                {items.map(([name, text]) => (
                  <div key={name}>
                    <dt className="text-brand font-bold text-balance">{name}</dt>
                    <dd className="mt-1.5 ml-0 text-body text-ink-2">{text}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </section>

        <Section
          id="privacy"
          title="Your data stays yours"
          intro="A job hunt says a lot about you, so the record of it stays on your own device."
          className="border-y border-line bg-surface"
        >
          <dl className="arrive m-0 grid gap-x-10 gap-y-8 md:grid-cols-2">
            {PRIVACY.map(([name, text]) => (
              <div key={name}>
                <dt className="text-brand font-bold text-balance">{name}</dt>
                <dd className="mt-1.5 ml-0 text-body text-ink-2">{text}</dd>
              </div>
            ))}
          </dl>
        </Section>

        <Section
          id="install"
          title="Run your own copy"
          intro={
            <>
              You need Node.js 22.12 or newer and pnpm 10. Then open http://127.0.0.1:4817. The{" "}
              <a href={`${REPO}#readme`} className={linkClass}>
                README
              </a>{" "}
              covers the clipper, AI setup and backups.
            </>
          }
        >
          <pre
            // It scrolls sideways on a phone, so the keyboard has to be able to reach it.
            // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region
            tabIndex={0}
            className="arrive m-0 overflow-x-auto border border-ink bg-surface p-5 font-mono text-table md:p-6"
          >
            <code>{`git clone ${REPO}.git
cd Job-Tracker
pnpm install
pnpm keygen    # creates your recovery key. Save it.
pnpm build
pnpm start`}</code>
          </pre>
        </Section>

        <Section
          id="contribute"
          title="Open source, and better with your help"
          className="border-t border-line"
          intro={
            <>
              <p>
                The whole project is public under the AGPL-3.0 licence, and contributions of any
                size are welcome. The guide shows how to set it up and send a pull request.
              </p>
              <Button asChild className="mt-5">
                <a href={`${REPO}/blob/main/CONTRIBUTING.md`}>Read the contributing guide</a>
              </Button>
            </>
          }
        >
          <ul className="arrive m-0 p-0">
            {HELP.map(([name, text, href]) => (
              <li
                key={name}
                className="list-none border-t border-line py-4 first:border-t-0 first:pt-0"
              >
                <a href={href} className={`text-brand ${linkClass}`}>
                  {name}
                </a>
                <p className="mt-1 text-body text-ink-2">{text}</p>
              </li>
            ))}
            <li className="list-none border-t border-line pt-4 text-body text-ink-2">
              Not a developer?{" "}
              <a href={REPO} className={linkClass}>
                Star the project
              </a>{" "}
              and share it with someone who is job hunting.
            </li>
          </ul>
        </Section>

        <Section id="faq" title="Questions" className="border-t border-line">
          {FAQ.map(([question, answer]) => (
            <details key={question} className="border-b border-line">
              <summary className="cursor-pointer py-4 text-brand font-bold">{question}</summary>
              <p className="max-w-2xl pb-5 text-body text-ink-2">{answer}</p>
            </details>
          ))}
        </Section>

        <div className="dots border-t border-ink">
          <div className={cn(pageClass, "arrive py-20 text-center")}>
            <h2 className={headingClass}>Have a look around.</h2>
            <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
              <OpenButton demo={demo} />
              <Button asChild>
                <a href={REPO}>View the code on GitHub</a>
              </Button>
            </div>
          </div>
        </div>
      </main>

      <footer className="border-t border-line text-body text-ink-2">
        <div
          className={cn(
            pageClass,
            "flex flex-col gap-8 py-12 md:flex-row md:items-center md:justify-between md:py-16",
          )}
        >
          <div className="flex flex-col gap-2">
            <p className="text-brand font-bold text-ink">Job Application Tracker</p>
            <p className="text-ink-3">Free and open source, under the AGPL-3.0 licence.</p>
          </div>
          <div className="flex flex-col gap-4 sm:flex-row sm:gap-10">
            <p>
              Built by{" "}
              <a href={AUTHOR.url} rel="author" className={linkClass}>
                {AUTHOR.name}
              </a>
            </p>
            <a href={REPO} className={linkClass}>
              Source on GitHub
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
