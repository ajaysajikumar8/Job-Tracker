// The invented tracker behind the public demo (ADR 0002). Nothing here is a real person, employer
// or posting; every name is made up and every address uses the reserved `.example` domain.
// All dates are offsets in days from the day the demo database is built, so the data never goes stale
// as long as it is rebuilt (`demo-tracker.ts`). The demo shows skills and fit scores, but they are
// written here by hand: building the demo needs no AI, and the demo itself makes no AI calls.
// They are labelled as sample values, never as the output of a model.

type Stage = "APPLIED" | "ASSESSMENT" | "INTERVIEW" | "OFFER" | "REJECTED";
type Reason = "rejected" | "no_response" | "withdrawn";

export type DemoStep = { to: Stage; daysAgo: number; reason?: Reason; note?: string };

type GovCriteria = {
  /** Upper age limit, and the higher one for OBC. */
  age?: { max: number; obc?: number };
  qualification?: { minLevel: string; disciplines?: string[] };
  domicile?: string[];
};

export type DemoJob = {
  ref: string;
  sector: "GOVERNMENT" | "PRIVATE";
  organization: string;
  title: string;
  /** The ref of the rejected posting this one re-applies to (it keeps that posting's details). */
  repostOf?: string;
  workModel?: "onsite" | "hybrid" | "remote";
  vacancies?: number;
  /** Seats by category, copied (invented) from the notification. */
  seats?: Record<string, number>;
  /** Days from the build day; negative = already closed. */
  deadlineInDays?: number;
  criteria?: GovCriteria;
  description?: string;
  /** Private jobs: what the demo shows as the fit score (0 to 100) and the skills read from the description. Written by hand, not by a model. */
  fit?: number;
  skills?: string[];
  createdDaysAgo: number;
  steps?: DemoStep[];
  recruiter?: { name: string; contact: string };
  followUpsDaysAgo?: number[];
  override?: { value: "eligible" | "ineligible"; note: string };
  /** What the eligibility engine must say (government jobs only). Checked by the tests. */
  expect?: "eligible" | "ineligible" | "needs_info";
};

/** A 28-year-old OBC candidate from Karnataka, BTech done and an MTech under way. Date of birth is built from the build day. */
/** What the demo's stored skills and scores say made them. */
export const DEMO_SOURCE = { provider: "demo", model: "demo sample" };

export const DEMO_PROFILE = {
  ageYears: 28,
  ageExtraMonths: 5,
  category: "cat:obc",
  domicile: "reg:ka",
  qualifications: [
    {
      level: "lvl:bachelor",
      discipline: "disc:cs",
      status: "completed" as const,
      completed_on: "2020-06-30",
    },
    { level: "lvl:master", discipline: "disc:cs", status: "pursuing" as const },
  ],
  yearsOfExperience: 5,
  ctc: 1_200_000,
  skills: ["Python", "TypeScript", "SQL", "React", "Docker", "REST APIs"],
};

const engineering = "disc:engineering";
const cs = "disc:cs";
const it = "disc:it";

export const DEMO_JOBS: DemoJob[] = [
  // ── Government ───────────────────────────────────────────────────────────
  {
    ref: "g-je-cs",
    sector: "GOVERNMENT",
    organization: "Coastal State Public Service Commission",
    title: "Junior Engineer (Computer Science)",
    vacancies: 42,
    seats: {
      "cat:gen": 17,
      "cat:ews": 4,
      "cat:obc": 11,
      "cat:sc": 6,
      "cat:st": 4,
      "special:pwbd": 2,
    },
    deadlineInDays: 21,
    criteria: {
      age: { max: 32, obc: 35 },
      qualification: { minLevel: "lvl:bachelor", disciplines: [cs, it] },
    },
    createdDaysAgo: 3,
    expect: "eligible",
  },
  {
    ref: "g-asst-prog",
    sector: "GOVERNMENT",
    organization: "Harbourline Port Authority",
    title: "Assistant Programmer (Grade II)",
    vacancies: 18,
    seats: { "cat:gen": 8, "cat:ews": 1, "cat:obc": 5, "cat:sc": 3, "cat:st": 1 },
    deadlineInDays: 9,
    criteria: {
      age: { max: 30, obc: 33 },
      qualification: { minLevel: "lvl:master", disciplines: [cs, it] },
    },
    createdDaysAgo: 6,
    expect: "needs_info",
  },
  {
    ref: "g-srf",
    sector: "GOVERNMENT",
    organization: "Federal Standards Laboratory",
    title: "Senior Research Fellow (Computing)",
    vacancies: 6,
    deadlineInDays: 33,
    criteria: {
      age: { max: 35 },
      qualification: { minLevel: "lvl:doctorate", disciplines: [cs] },
    },
    createdDaysAgo: 2,
    expect: "ineligible",
  },
  {
    ref: "g-des",
    sector: "GOVERNMENT",
    organization: "Meridian Municipal Corporation",
    title: "Data Entry Supervisor",
    vacancies: 25,
    // One short of the total on purpose, so the demo shows the mismatch prompt.
    seats: { "cat:gen": 11, "cat:ews": 2, "cat:obc": 6, "cat:sc": 4, "cat:st": 1 },
    deadlineInDays: 16,
    criteria: { age: { max: 24, obc: 27 }, qualification: { minLevel: "lvl:bachelor" } },
    createdDaysAgo: 8,
    expect: "ineligible",
  },
  {
    ref: "g-ae-it",
    sector: "GOVERNMENT",
    organization: "Western Hills Power Distribution Company",
    title: "Assistant Engineer (IT)",
    vacancies: 12,
    deadlineInDays: 30,
    criteria: {
      age: { max: 32, obc: 35 },
      qualification: { minLevel: "lvl:bachelor", disciplines: [engineering] },
      domicile: ["reg:kl", "reg:tn"],
    },
    createdDaysAgo: 5,
    expect: "ineligible",
  },
  {
    ref: "g-sysanalyst",
    sector: "GOVERNMENT",
    organization: "Northern Plains Revenue Service",
    title: "Systems Analyst",
    vacancies: 9,
    deadlineInDays: 11,
    criteria: {
      age: { max: 27, obc: 30 },
      qualification: { minLevel: "lvl:bachelor", disciplines: [engineering] },
    },
    createdDaysAgo: 15,
    steps: [
      { to: "APPLIED", daysAgo: 12, note: "Applied on the portal; kept the acknowledgement." },
    ],
    expect: "eligible",
  },
  {
    ref: "g-clerk-ops",
    sector: "GOVERNMENT",
    organization: "Kaveri Basin Irrigation Department",
    title: "Junior Assistant (Computer Operator)",
    vacancies: 60,
    deadlineInDays: -35,
    criteria: { age: { max: 30, obc: 33 }, qualification: { minLevel: "lvl:bachelor" } },
    createdDaysAgo: 50,
    steps: [
      { to: "APPLIED", daysAgo: 40 },
      { to: "ASSESSMENT", daysAgo: 6, note: "Written test on a weekday morning." },
    ],
    expect: "eligible",
  },
  {
    ref: "g-programmer",
    sector: "GOVERNMENT",
    organization: "Eastern Delta Treasury Directorate",
    title: "Programmer",
    vacancies: 14,
    deadlineInDays: -60,
    criteria: {
      age: { max: 32, obc: 35 },
      qualification: { minLevel: "lvl:bachelor", disciplines: [cs, it] },
    },
    createdDaysAgo: 70,
    steps: [
      { to: "APPLIED", daysAgo: 66 },
      { to: "ASSESSMENT", daysAgo: 30 },
      { to: "INTERVIEW", daysAgo: 4, note: "Panel interview; documents to be verified first." },
    ],
    followUpsDaysAgo: [2],
    expect: "eligible",
  },
  {
    ref: "g-stat-1",
    sector: "GOVERNMENT",
    organization: "Hillcrest Technical Education Board",
    title: "Statistician (IT Cell)",
    vacancies: 5,
    deadlineInDays: -380,
    criteria: {
      age: { max: 30, obc: 33 },
      qualification: { minLevel: "lvl:bachelor", disciplines: [cs, it] },
    },
    createdDaysAgo: 400,
    steps: [
      { to: "APPLIED", daysAgo: 395 },
      {
        to: "REJECTED",
        daysAgo: 300,
        reason: "rejected",
        note: "Cut-off was higher than my written-test score. Practise the quantitative section.",
      },
    ],
    expect: "eligible",
  },
  {
    ref: "g-stat-2",
    sector: "GOVERNMENT",
    organization: "Hillcrest Technical Education Board",
    title: "Statistician (IT Cell)",
    repostOf: "g-stat-1",
    createdDaysAgo: 250,
    steps: [
      { to: "APPLIED", daysAgo: 245 },
      { to: "REJECTED", daysAgo: 120, reason: "no_response" },
    ],
  },
  {
    ref: "g-stat-3",
    sector: "GOVERNMENT",
    organization: "Hillcrest Technical Education Board",
    title: "Statistician (IT Cell)",
    repostOf: "g-stat-2",
    createdDaysAgo: 60,
    steps: [
      { to: "APPLIED", daysAgo: 55 },
      { to: "ASSESSMENT", daysAgo: 9 },
    ],
  },
  {
    ref: "g-sci-asst",
    sector: "GOVERNMENT",
    organization: "Coastal Marine Research Council",
    title: "Scientific Assistant (Software)",
    vacancies: 7,
    deadlineInDays: -70,
    criteria: {
      age: { max: 30, obc: 33 },
      qualification: { minLevel: "lvl:bachelor", disciplines: [cs, it] },
    },
    createdDaysAgo: 90,
    steps: [
      { to: "APPLIED", daysAgo: 85 },
      {
        to: "REJECTED",
        daysAgo: 40,
        reason: "withdrawn",
        note: "Withdrew after accepting another offer.",
      },
    ],
    expect: "eligible",
  },
  {
    ref: "g-netadmin",
    sector: "GOVERNMENT",
    organization: "Riverbend District Court Establishment",
    title: "Network Administrator",
    vacancies: 4,
    deadlineInDays: 14,
    criteria: { age: { max: 22, obc: 25 }, qualification: { minLevel: "lvl:bachelor" } },
    createdDaysAgo: 4,
    override: {
      value: "eligible",
      note: "The notification extends the limit for serving staff; my service certificate is in hand",
    },
    expect: "ineligible",
  },
  {
    ref: "g-lib-it",
    sector: "GOVERNMENT",
    organization: "Coastal University Registrar's Office",
    title: "Library IT Assistant",
    vacancies: 3,
    deadlineInDays: 45,
    criteria: { age: { max: 35, obc: 38 }, qualification: { minLevel: "lvl:bachelor" } },
    createdDaysAgo: 1,
    expect: "eligible",
  },

  // ── Private ──────────────────────────────────────────────────────────────
  {
    ref: "p-quillstone",
    fit: 91,
    skills: ["Python", "FastAPI", "PostgreSQL", "Docker", "pytest", "REST APIs", "SQL"],
    sector: "PRIVATE",
    organization: "Quillstone Labs",
    title: "Backend Engineer, Payments",
    workModel: "hybrid",
    deadlineInDays: 10,
    description:
      "Quillstone Labs builds payment infrastructure for small online shops. As a backend engineer on the Payments team you will design and run the REST APIs that create charges, handle refunds and reconcile settlements. We work in Python with FastAPI and PostgreSQL, ship in Docker containers, and write tests with pytest. You will own services end to end, from design review to on-call. We expect solid SQL, clear API design and a habit of writing things down.",
    createdDaysAgo: 28,
    steps: [
      { to: "APPLIED", daysAgo: 20 },
      { to: "ASSESSMENT", daysAgo: 12, note: "Take-home: a refund-reconciliation service." },
      { to: "INTERVIEW", daysAgo: 3, note: "System design round with two engineers." },
    ],
    recruiter: { name: "Dana Whitfield", contact: "dana.whitfield@quillstone.example" },
    followUpsDaysAgo: [8],
  },
  {
    ref: "p-fernwood",
    fit: 78,
    skills: ["Python", "SQL", "Airflow", "PostgreSQL", "BigQuery", "Docker"],
    sector: "PRIVATE",
    organization: "Fernwood Analytics",
    title: "Data Engineer",
    workModel: "remote",
    description:
      "Fernwood Analytics helps retailers understand demand. You will build and maintain batch data pipelines in Python and SQL, model data in a warehouse, and keep the pipelines tested and observable. Experience with Airflow or a similar scheduler, PostgreSQL or BigQuery, and Docker is expected. You will work closely with analysts and need to explain data quality problems in plain language.",
    createdDaysAgo: 5,
  },
  {
    ref: "p-lumen",
    fit: 76,
    skills: ["React", "TypeScript", "Node.js", "PostgreSQL"],
    sector: "PRIVATE",
    organization: "Lumen Ledger",
    title: "Full-Stack Engineer",
    workModel: "hybrid",
    deadlineInDays: 18,
    description:
      "Lumen Ledger is accounting software for freelancers. We are hiring a full-stack engineer to work across a React and TypeScript front end and a Node.js API backed by PostgreSQL. You will build features from idea to release, care about accessibility, and write tests at every level. We value small pull requests, honest code review and a calm release process.",
    createdDaysAgo: 9,
    steps: [{ to: "APPLIED", daysAgo: 5 }],
  },
  {
    ref: "p-tessellate",
    fit: 72,
    skills: ["Kubernetes", "Docker", "Terraform", "Python", "Bash"],
    sector: "PRIVATE",
    organization: "Tessellate Systems",
    title: "Platform Engineer",
    workModel: "remote",
    description:
      "Tessellate runs a multi-tenant analytics platform on Kubernetes. The platform team provides the paved road for product engineers: CI/CD pipelines, Terraform modules, container images and observability. You should be comfortable with Kubernetes, Docker, Terraform and a scripting language such as Python or Bash, and enjoy making other engineers faster.",
    createdDaysAgo: 4,
  },
  {
    ref: "p-brightwater",
    fit: 89,
    skills: ["Python", "FastAPI", "PostgreSQL", "Docker"],
    sector: "PRIVATE",
    organization: "Brightwater Health",
    title: "Senior Python Developer",
    workModel: "hybrid",
    description:
      "Brightwater Health builds scheduling and records software for clinics. The Senior Python Developer designs FastAPI services, models patient-safe data in PostgreSQL, and mentors two junior engineers. You will work with strict privacy requirements, so care for testing, auditing and clear documentation matters. Docker and a cloud platform are part of the daily toolkit.",
    createdDaysAgo: 60,
    steps: [
      { to: "APPLIED", daysAgo: 45 },
      { to: "ASSESSMENT", daysAgo: 33 },
      { to: "INTERVIEW", daysAgo: 18 },
      { to: "OFFER", daysAgo: 3, note: "Offer letter received; reply requested within two weeks." },
    ],
    recruiter: { name: "Marcus Hale", contact: "marcus.hale@brightwater.example" },
    followUpsDaysAgo: [10],
  },
  {
    ref: "p-orchard",
    fit: 68,
    skills: ["React", "TypeScript"],
    sector: "PRIVATE",
    organization: "Orchard & Pine Retail Tech",
    title: "Frontend Engineer",
    workModel: "onsite",
    description:
      "Orchard & Pine builds the storefront and checkout used by independent grocers. As a frontend engineer you will work in React and TypeScript, turn designs into accessible components, and keep the storefront fast on slow phones. You will pair with designers and the backend team and help us improve our component library and test coverage.",
    createdDaysAgo: 7,
  },
  {
    ref: "p-northgate",
    fit: 26,
    skills: ["Kotlin", "Jetpack Compose", "Android"],
    sector: "PRIVATE",
    organization: "Northgate Mobility",
    title: "Android Engineer",
    workModel: "hybrid",
    description:
      "Northgate Mobility makes the driver app for a city bus network. You will build and maintain the Android app in Kotlin with Jetpack Compose, integrate with GPS and real-time schedules, and publish to the Play Store. Experience with offline-first design, background services and Android performance profiling is important.",
    createdDaysAgo: 11,
  },
  {
    ref: "p-cobalt",
    fit: 34,
    skills: ["PyTorch", "Python", "deep learning", "statistics"],
    sector: "PRIVATE",
    organization: "Cobalt Genomics",
    title: "Machine Learning Engineer",
    workModel: "remote",
    description:
      "Cobalt Genomics applies machine learning to sequencing data. You will train and evaluate deep learning models with PyTorch, work with bioinformatics pipelines, and productionise models for research scientists. A background in statistics or computational biology, Python and experience with GPU training is required.",
    createdDaysAgo: 55,
    steps: [
      { to: "APPLIED", daysAgo: 50 },
      {
        to: "REJECTED",
        daysAgo: 22,
        reason: "rejected",
        note: "Wanted a research background in genomics.",
      },
    ],
  },
  {
    ref: "p-saffron",
    fit: 66,
    skills: ["Java", "Spring Boot", "PostgreSQL", "Kafka", "Docker", "REST APIs"],
    sector: "PRIVATE",
    organization: "Saffron Logistics",
    title: "Software Engineer II",
    workModel: "hybrid",
    description:
      "Saffron Logistics tracks parcels across six countries. You will build Java and Spring Boot services that consume tracking events, expose REST APIs to partners and keep delivery estimates accurate. We use PostgreSQL, Kafka and Docker, and we review every change. Good judgement about reliability and data modelling matters more than any single tool.",
    createdDaysAgo: 16,
    steps: [{ to: "APPLIED", daysAgo: 9 }],
    followUpsDaysAgo: [1],
  },
  {
    ref: "p-paperkite",
    fit: 22,
    skills: ["Markdown", "OpenAPI", "static site generators"],
    sector: "PRIVATE",
    organization: "Paperkite",
    title: "Technical Writer, APIs",
    workModel: "remote",
    description:
      "Paperkite sells an email API to developers. You will write and maintain reference documentation, tutorials and migration guides, and work with engineers to keep them accurate. You should read code comfortably, write clearly, and have experience with documentation tooling such as Markdown, static site generators and OpenAPI.",
    createdDaysAgo: 12,
  },
  {
    ref: "p-vantage",
    fit: 9,
    skills: ["C", "ARM", "RTOS"],
    sector: "PRIVATE",
    organization: "Vantage Embedded",
    title: "Firmware Engineer",
    workModel: "onsite",
    description:
      "Vantage Embedded designs motor controllers for industrial equipment. You will write firmware in C for ARM microcontrollers under an RTOS, bring up new boards, debug with oscilloscopes and logic analysers, and follow functional-safety practices. A degree in electronics or embedded systems and hands-on hardware experience are required.",
    createdDaysAgo: 14,
  },
  {
    ref: "p-meadowlark",
    fit: 14,
    skills: ["SAP", "ABAP", "S/4HANA"],
    sector: "PRIVATE",
    organization: "Meadowlark Insurance",
    title: "SAP ABAP Consultant",
    workModel: "onsite",
    description:
      "Meadowlark Insurance is rolling out SAP across its claims operations. The ABAP consultant will develop reports, interfaces and enhancements, support functional consultants, and handle transports between systems. Prior SAP ABAP and S/4HANA experience and a strong sense of process are needed.",
    createdDaysAgo: 20,
  },
  {
    ref: "p-halcyon",
    fit: 70,
    skills: ["Go", "Redis", "PostgreSQL", "gRPC"],
    sector: "PRIVATE",
    organization: "Halcyon Games",
    title: "Backend Engineer, Live Services",
    workModel: "remote",
    description:
      "Halcyon Games runs the online services behind a mobile puzzle game: accounts, leaderboards, in-app purchases and events. You will build services in Go with Redis and PostgreSQL, keep them fast under spiky traffic and help the team ship weekly. Experience with REST or gRPC APIs, load testing and cloud deployment is welcome.",
    createdDaysAgo: 6,
  },
  {
    ref: "p-ironbark",
    fit: 58,
    skills: ["Python", "JavaScript", "Burp Suite", "threat modelling"],
    sector: "PRIVATE",
    organization: "Ironbark Security",
    title: "Application Security Engineer",
    workModel: "hybrid",
    description:
      "Ironbark Security reviews and hardens customer applications. You will perform code reviews and threat modelling, automate security testing in CI pipelines, and help developers fix findings. Strong knowledge of web security, Python or JavaScript, and tools such as Burp Suite and static analysers is expected.",
    createdDaysAgo: 24,
    steps: [
      { to: "APPLIED", daysAgo: 14 },
      { to: "ASSESSMENT", daysAgo: 4, note: "Timed code-review exercise." },
    ],
  },
  {
    ref: "p-pebble",
    fit: 29,
    skills: ["web architectures", "cloud infrastructure"],
    sector: "PRIVATE",
    organization: "Pebble & Co",
    title: "Engineering Manager",
    workModel: "hybrid",
    description:
      "Pebble & Co is a marketplace for handmade goods. The engineering manager leads a team of eight, owns delivery and hiring, and grows engineers through coaching. You should have managed teams before, be comfortable with product and design partners, and keep a hands-on understanding of web architectures and cloud infrastructure.",
    createdDaysAgo: 13,
  },
  {
    ref: "p-sundial",
    fit: 82,
    skills: ["Django", "PostgreSQL", "Redis", "REST APIs", "Docker", "GitHub Actions"],
    sector: "PRIVATE",
    organization: "Sundial Education",
    title: "Python Developer",
    workModel: "remote",
    deadlineInDays: 25,
    description:
      "Sundial Education makes a learning platform for schools. You will develop Django applications with PostgreSQL and Redis, build REST APIs for the mobile app, and improve automated tests. We deploy with Docker and GitHub Actions. You should be friendly with code review and keen to talk to teachers about how the product is used.",
    createdDaysAgo: 5,
    steps: [{ to: "APPLIED", daysAgo: 2 }],
  },
  {
    ref: "p-kestrel",
    fit: 41,
    skills: ["Kubernetes", "Linux", "Python", "Bash", "monitoring"],
    sector: "PRIVATE",
    organization: "Kestrel Aerospace Software",
    title: "Site Reliability Engineer",
    workModel: "onsite",
    description:
      "Kestrel Aerospace Software operates ground-station software around the clock. The SRE will run Kubernetes clusters, build monitoring and alerting, lead incident reviews and automate operations in Python and Bash. Strong Linux and networking knowledge and an on-call mindset are required.",
    createdDaysAgo: 90,
    steps: [
      { to: "APPLIED", daysAgo: 80 },
      { to: "REJECTED", daysAgo: 30, reason: "no_response" },
    ],
  },
  {
    ref: "p-marigold",
    fit: 94,
    skills: ["Python", "FastAPI", "PostgreSQL", "REST APIs", "Docker", "TypeScript"],
    sector: "PRIVATE",
    organization: "Marigold Fintech",
    title: "Software Engineer, Lending APIs",
    workModel: "hybrid",
    deadlineInDays: 12,
    description:
      "Marigold Fintech provides loan origination APIs to small banks. You will build Python services with FastAPI and PostgreSQL, design clean REST APIs, write thorough tests and work with compliance on audit trails. Docker and CI/CD are part of the daily workflow. TypeScript knowledge for the internal admin console is a plus.",
    createdDaysAgo: 2,
  },
  {
    ref: "p-zephyr",
    fit: 47,
    skills: ["Docker", "REST APIs"],
    sector: "PRIVATE",
    organization: "Zephyr Cloudworks",
    title: "Solutions Engineer",
    workModel: "remote",
    description:
      "Zephyr Cloudworks sells managed hosting to software teams. A solutions engineer joins sales calls, builds proofs of concept, answers technical questions and writes integration guides. You should be at ease with Docker, REST APIs and at least one programming language, and enjoy explaining technical ideas to customers.",
    createdDaysAgo: 8,
  },
  {
    ref: "p-atlas",
    fit: 52,
    skills: ["SQL", "Python"],
    sector: "PRIVATE",
    organization: "Atlas Freight Tech",
    title: "Data Analyst",
    workModel: "hybrid",
    description:
      "Atlas Freight Tech needs a data analyst to turn shipment data into decisions. You will write SQL, build dashboards, define metrics with operations teams and present findings. Python for analysis is useful. Strong spreadsheet and visualisation skills and curiosity about logistics matter.",
    createdDaysAgo: 10,
  },
  {
    ref: "p-bluepine",
    fit: 45,
    skills: ["React", "TypeScript", "CSS"],
    sector: "PRIVATE",
    organization: "Bluepine Studio",
    title: "UX Engineer",
    workModel: "remote",
    description:
      "Bluepine Studio is a small design agency. The UX engineer builds and documents a design system in React and TypeScript, prototypes interactions, and works with designers on accessibility and motion. You should care about CSS, keyboard support and component APIs.",
    createdDaysAgo: 3,
  },
  {
    ref: "p-driftwood",
    fit: 64,
    skills: ["Python", "PostgreSQL", "REST APIs", "ROS", "Docker"],
    sector: "PRIVATE",
    organization: "Driftwood Robotics",
    title: "Backend Engineer, Fleet Services",
    workModel: "onsite",
    description:
      "Driftwood Robotics builds warehouse robots. The backend engineer designs the services that schedule and monitor a fleet, working in Python with PostgreSQL and message queues, and exposing REST APIs to the operator dashboard. Experience with ROS, real-time data or Docker is helpful.",
    createdDaysAgo: 22,
    steps: [
      { to: "APPLIED", daysAgo: 16 },
      { to: "ASSESSMENT", daysAgo: 6 },
    ],
  },
];

export type DemoBacklogItem = {
  source: "SCRAPER" | "CLIPPER";
  url: string;
  sector?: DemoJob["sector"];
  organization: string;
  title: string;
  workModel?: DemoJob["workModel"];
  vacancies?: number;
  /** Days from the build day. */
  deadlineInDays?: number;
  description?: string;
};

/** What waits in the demo's Backlog. The first is a later notice for the job `g-je-cs`. */
export const DEMO_BACKLOG: DemoBacklogItem[] = [
  {
    source: "SCRAPER",
    url: "https://notices.jobboard.example/coastal-psc-junior-engineer-computer-science",
    sector: "GOVERNMENT",
    organization: "Coastal State Public Service Commission",
    title: "Junior Engineer (Computer Science) Recruitment",
    vacancies: 48,
    deadlineInDays: 31,
  },
  {
    source: "SCRAPER",
    url: "https://notices.jobboard.example/lakeshore-water-board-computer-operator",
    sector: "GOVERNMENT",
    organization: "Lakeshore Water Supply Board",
    title: "Computer Operator",
    vacancies: 15,
    deadlineInDays: 19,
  },
  {
    source: "SCRAPER",
    url: "https://notices.jobboard.example/highland-forest-department-gis-technician",
    sector: "GOVERNMENT",
    organization: "Highland Forest Department",
    title: "GIS Technician",
    vacancies: 8,
    deadlineInDays: 27,
  },
  {
    source: "SCRAPER",
    url: "https://notices.jobboard.example/central-archives-digitisation-officer",
    sector: "GOVERNMENT",
    organization: "Central Archives Authority",
    title: "Digitisation Officer",
    deadlineInDays: 40,
  },
  {
    source: "CLIPPER",
    url: "https://careers.copperleaf.example/jobs/backend-developer",
    sector: "PRIVATE",
    organization: "Copperleaf Software",
    title: "Backend Developer",
    workModel: "remote",
    deadlineInDays: 15,
    description:
      "Copperleaf Software builds scheduling tools for clinics. You will write Python services, design REST APIs over PostgreSQL and keep the test suite fast.",
  },
  {
    source: "CLIPPER",
    url: "https://tinroof.example/careers/product-engineer",
    organization: "Tinroof Collective",
    title: "Product Engineer",
    workModel: "hybrid",
    description:
      "Tinroof Collective is a small team making budgeting software. The product engineer works in TypeScript and React, from the database to the screen.",
  },
];

export type DemoTopic = {
  title: string;
  topics?: DemoTopic[];
  /** Leaves only: ticked this many days before the build day. */
  doneDaysAgo?: number;
  /** When it was revised, in days before the build day, oldest first. */
  revisedDaysAgo?: number[];
};

/** An invented study plan: some topics due for revision, some not yet, some untouched. */
export const DEMO_SYLLABUS: DemoTopic[] = [
  {
    title: "Programming and data structures",
    topics: [
      { title: "Arrays and linked lists", doneDaysAgo: 40, revisedDaysAgo: [39, 36, 29] },
      { title: "Trees and graphs", doneDaysAgo: 12, revisedDaysAgo: [11] },
      { title: "Sorting and searching", doneDaysAgo: 5, revisedDaysAgo: [4, 1] },
      { title: "Recursion" },
    ],
  },
  {
    title: "Databases",
    topics: [
      { title: "SQL queries", doneDaysAgo: 1 },
      {
        title: "Design",
        topics: [
          { title: "Normalisation", doneDaysAgo: 3, revisedDaysAgo: [2] },
          { title: "Indexing" },
        ],
      },
      { title: "Transactions" },
    ],
  },
  {
    title: "General aptitude",
    topics: [{ title: "Number series" }, { title: "Reading comprehension" }],
  },
];
