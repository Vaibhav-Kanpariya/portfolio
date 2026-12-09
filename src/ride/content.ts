import { career, clusters, impact, mastermind, ntn, profile, projects, skills, type ClusterId } from "@/content/portfolio";

/**
 * Where the portfolio sits along the lap. Stations are metres from the start
 * line; the lap is 3600 m and closes on itself.
 */

export type ChapterId = "start" | "career" | "impact" | "projects" | "skills" | "contact";

export const chapters: { id: ChapterId; no: string; label: string; s: number; end: number; note: string }[] = [
  { id: "start", no: "01", label: "Start", s: 0, end: 600, note: "First light" },
  { id: "career", no: "02", label: "Career", s: 600, end: 1200, note: "2019 to now" },
  { id: "impact", no: "03", label: "Impact", s: 1200, end: 1800, note: "What it added up to" },
  { id: "projects", no: "04", label: "Projects", s: 1800, end: 2620, note: "Six builds" },
  { id: "skills", no: "05", label: "Skills", s: 2620, end: 3080, note: `${skills.length} tools` },
  { id: "contact", no: "06", label: "Contact", s: 3080, end: 3600, note: "Say hello" },
];

export function chapterAt(s: number) {
  for (const c of chapters) if (s >= c.s && s < c.end) return c;
  return chapters[0];
}

export type Panel = {
  id: string;
  kicker: string;
  title: string;
  lines: string[];
  tags?: string[];
  links?: { label: string; href: string; external?: boolean }[];
};

/** What the caption card shows while a landmark is coming up. */
export type Beat = {
  id: string;
  chapter: ChapterId;
  from: number;
  to: number;
  kicker: string;
  title: string;
  text: string;
  panel?: string;
  links?: { label: string; href: string; external?: boolean }[];
  chips?: { label: string; color: string }[];
};

/* ── career: three roadside boards ── */
export const careerStops = career.map((job, i) => ({
  job,
  s: 720 + i * 165,
}));

/* ── impact: four figures standing across the valley ── */
export const impactStops = impact.map((m, i) => ({
  value: m.value === "35%" ? "-35%" : m.value,
  text: m.text,
  s: 1300 + i * 135,
}));

/* ── projects: six billboards ── */
const skillLabel = (id: string) => skills.find((s) => s.id === id)?.label ?? id;
const projectCopy: Record<string, { figure: string; unit: string; line: string; color: string; ink: string }> = {
  mastermind: {
    figure: "20:1",
    unit: "creators in, shortlist out",
    line: "An agent that reads a brand's brief and narrows 2,000+ creators to the best 100 to 200, with no one curating by hand.",
    color: "#B9A2FF",
    ink: "#1b1440",
  },
  ntn: {
    figure: "0",
    unit: "people in the loop",
    line: "No-Touch Negotiation: AI agents that close creator deals over email, with a retry queue so no reply is dropped.",
    color: "#FFB877",
    ink: "#3a1c05",
  },
  influenzer: {
    figure: "200+",
    unit: "brands on the platform",
    line: "An influencer marketing platform taken from a blank page to a live product in 8 releases.",
    color: "#FF8FB4",
    ink: "#40081e",
  },
  steroids: {
    figure: "DLQ",
    unit: "nothing gets lost",
    line: "The backend that runs AI agents asynchronously: queues, worker patterns, dead-letter handling and Pub/Sub.",
    color: "#7FDDB0",
    ink: "#07301f",
  },
  analytics: {
    figure: "1.2M+",
    unit: "analytics calls a day",
    line: "100+ tracked product events that cut acquisition cost by 35% and lifted conversions by 20%.",
    color: "#F3E07C",
    ink: "#3a3004",
  },
  urc: {
    figure: "-70%",
    unit: "developer workload",
    line: "Universal Rest Client: automates SIEM platform integrations, built in Python and FastAPI at Crest Data.",
    color: "#8FD3FF",
    ink: "#062a40",
  },
};

export const projectStops = projects.map((p, i) => ({
  project: p,
  ...projectCopy[p.id],
  tags: p.uses.slice(0, 4).map(skillLabel),
  s: 1905 + i * 122,
  side: (i % 2 === 0 ? 1 : -1) as 1 | -1,
}));

/* ── skills: one banner per tool, grouped by cluster ── */
const clusterOrder: ClusterId[] = ["ai", "cloud", "backend", "frontend", "observability"];
const ordered = clusterOrder.flatMap((c) => skills.filter((s) => s.cluster === c));
export const skillStops = ordered.map((sk, i) => ({
  skill: sk,
  color: clusters[sk.cluster].color,
  s: 2650 + i * 10.6,
  side: (i % 2 === 0 ? 1 : -1) as 1 | -1,
}));

export const NAME_S = 330;
export const CONTACT_S = 3310;

export const panels: Record<string, Panel> = {
  mastermind: {
    id: "mastermind",
    kicker: "Flagship project",
    title: mastermind.title,
    lines: [mastermind.intro, ...mastermind.stages.map((s) => `${s.title}. ${s.text}`)],
    tags: mastermind.stack,
  },
  ntn: {
    id: "ntn",
    kicker: ntn.fullTitle,
    title: ntn.title,
    lines: [ntn.intro, ...ntn.points],
    tags: ntn.stack,
  },
  influenzer: {
    id: "influenzer",
    kicker: "0-to-1 influencer marketing platform",
    title: "Influenzer.ai",
    lines: [career[2].points[0], ...impact.map((m) => `${m.value} ${m.text}`)],
    tags: projectStops[2].tags,
  },
  steroids: {
    id: "steroids",
    kicker: "Agent-execution backend",
    title: "Steroids.ai",
    lines: [career[2].points[1], career[2].points[2]],
    tags: projectStops[3].tags,
  },
  analytics: {
    id: "analytics",
    kicker: "Product analytics",
    title: "Analytics layer",
    lines: [`${impact[2].value} ${impact[2].text}`, `${impact[3].value} ${impact[3].text}`],
    tags: projectStops[4].tags,
  },
  urc: {
    id: "urc",
    kicker: "Crest Data Systems",
    title: "Universal Rest Client",
    lines: career[1].points,
    tags: projectStops[5].tags,
  },
  ...Object.fromEntries(
    career.map((j) => [
      j.id,
      {
        id: j.id,
        kicker: `${j.start} to ${j.end}`,
        title: j.title,
        lines: [`${j.org}${j.orgNote ? `, working on ${j.orgNote}` : ""}. ${j.place}.`, ...j.points],
      } satisfies Panel,
    ]),
  ),
  contact: {
    id: "contact",
    kicker: "Contact",
    title: "Send me a brief",
    lines: ["Open to full stack and AI engineering roles. Email is the fastest way to reach me."],
    links: [
      { label: profile.email, href: `mailto:${profile.email}` },
      { label: "LinkedIn", href: profile.linkedin, external: true },
      { label: "GitHub", href: profile.github, external: true },
      { label: "Résumé (PDF)", href: profile.resume, external: true },
    ],
  },
};

export const beats: Beat[] = [
  {
    id: "start",
    chapter: "start",
    from: 0,
    to: 590,
    kicker: `${profile.role} · ${profile.focus}`,
    title: profile.headline,
    text: "This road is my portfolio, and it never ends. One lap is one day: career, impact, projects, skills, contact.",
    links: [
      { label: "Résumé", href: "/resume" },
      { label: "Email me", href: `mailto:${profile.email}` },
    ],
  },
  ...careerStops.map(
    ({ job, s }): Beat => ({
      id: `career-${job.id}`,
      chapter: "career",
      from: s - 125,
      to: s + 38,
      kicker: `${job.start} to ${job.end}`,
      title: job.label,
      text: `${job.title}. ${job.points[0]}`,
      panel: job.id,
    }),
  ),
  ...impactStops.map(
    (m, i): Beat => ({
      id: `impact-${i}`,
      chapter: "impact",
      from: m.s - 95,
      to: m.s + 38,
      kicker: "Impact",
      title: impact[i].value,
      text: m.text.charAt(0).toUpperCase() + m.text.slice(1),
    }),
  ),
  ...projectStops.map(
    (p): Beat => ({
      id: `project-${p.project.id}`,
      chapter: "projects",
      from: p.s - 100,
      to: p.s + 20,
      kicker: p.project.kind,
      title: p.project.label,
      text: p.line,
      panel: p.project.id,
    }),
  ),
  {
    id: "skills",
    chapter: "skills",
    from: 2625,
    to: 3070,
    kicker: "Skills",
    title: `${skills.length} tools, five kinds`,
    text: "Every banner on this stretch is something I work with. The colour says what kind.",
    chips: clusterOrder.map((c) => ({ label: clusters[c].label, color: clusters[c].color })),
  },
  {
    id: "contact",
    chapter: "contact",
    from: 3090,
    to: 3590,
    kicker: "Contact",
    title: "Say hello",
    text: "Open to full stack and AI engineering roles. Email is the fastest way to reach me.",
    links: [
      { label: profile.email, href: `mailto:${profile.email}` },
      { label: "LinkedIn", href: profile.linkedin, external: true },
      { label: "GitHub", href: profile.github, external: true },
      { label: "Résumé", href: "/resume" },
    ],
  },
];

export function beatAt(s: number) {
  for (const b of beats) if (s >= b.from && s < b.to) return b;
  return null;
}
