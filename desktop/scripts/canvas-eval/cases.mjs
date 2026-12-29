/**
 * The fixed canvas eval set: one case per canvas shape, each with the request
 * a user would type, the data an agent would have gathered, and what a good
 * canvas for it must contain. Change a case only on purpose: scores are only
 * comparable across runs of the same cases.
 */

const campaigns = [
  ["NFPA 70E Training", 3120, 52, 3300, 40],
  ["Arc Flash Courses", 2240, 31, 2050, 28],
  ["Brand", 410, 22, 380, 19],
  ["Electrical Safety PMax", 1380, 9, 980, 11],
  ["Remarketing", 330, 6, 360, 5],
].flatMap(([campaign, spend, leads, priorSpend, priorLeads]) => [
  { campaign, period: "current", spend, leads },
  { campaign, period: "previous", spend: priorSpend, leads: priorLeads },
]);

const daily = Array.from({ length: 30 }, (_, index) => ({
  date: `2026-10-${String(index + 1).padStart(2, "0")}`,
  spend: 220 + ((index * 37) % 90),
  leads: 2 + ((index * 7) % 6),
}));

export const CANVAS_EVAL_CASES = [
  {
    id: "ads-report",
    shape: "report",
    question: "Why did leads change this month, and where should budget go next?",
    prompt: "Build the monthly Google Ads report for Acme: how leads and cost per lead moved versus the prior 30 days, by campaign, and what to do with the budget.",
    datasets: { campaigns, daily },
    expect: {
      anyOf: [["Verdict", "PeriodReport"], ["WaterfallChart", "ComboChart", "LineChart", "BarChart", "PeriodReport"], ["Recommendation", "ApprovalList", "AskButton"]],
    },
  },
  {
    id: "pricing-decision",
    shape: "decision",
    question: "Which pricing model should Northwind launch with?",
    prompt: "Compare the three pricing options for Northwind and recommend one. Weigh expected monthly revenue, conversion risk, and how simple each is to explain.",
    datasets: {
      options: [
        { option: "Single plan $12/mo", expected_mrr: 1450, conversion_risk: "low", simplicity: 5, notes: "One price, annual discount" },
        { option: "Two tiers $8 / $20", expected_mrr: 1720, conversion_risk: "medium", simplicity: 3, notes: "Study tools gated on Pro" },
        { option: "Usage based", expected_mrr: 1180, conversion_risk: "high", simplicity: 2, notes: "Credits per AI study" },
      ],
    },
    expect: { components: ["Recommendation"], anyOf: [["Table", "Board", "Matrix2x2", "BarChart"]] },
  },
  {
    id: "roadmap-matrix",
    shape: "decision",
    question: "Which Q1 bets should we prioritize?",
    prompt: "Lay out the Q1 roadmap candidates by impact and effort so I can drag them around, and recommend the top three.",
    datasets: {
      bets: [
        { bet: "Canvas boards", impact: 0.84, effort: 0.64 },
        { bet: "Expand canvas to full window", impact: 0.72, effort: 0.17 },
        { bet: "Gmail triage skill", impact: 0.88, effort: 0.33 },
        { bet: "Shared team workspaces", impact: 0.66, effort: 0.84 },
        { bet: "Light theme polish", impact: 0.28, effort: 0.18 },
        { bet: "iOS offline mode", impact: 0.3, effort: 0.8 },
        { bet: "Plugin marketplace", impact: 0.16, effort: 0.64 },
      ],
    },
    expect: { components: ["Board"], anyOf: [["Recommendation", "Verdict"]] },
  },
  {
    id: "onboarding-plan",
    shape: "plan",
    question: "What should a new user do in their first session?",
    prompt: "Map the first-session onboarding flow for Outpost: account setup, the choice of what to connect first, the first win, and where people drop off.",
    datasets: {
      steps: [
        { step: "Download Outpost", phase: "Account", drop_off: 0.08 },
        { step: "Sign in with Google", phase: "Account", drop_off: 0.12 },
        { step: "Name your workspace", phase: "Account", drop_off: 0.03 },
        { step: "Choose what to connect", phase: "Connect", drop_off: 0.15 },
        { step: "Connect Gmail", phase: "Connect", drop_off: 0.22 },
        { step: "Open a code folder", phase: "Connect", drop_off: 0.09 },
        { step: "First agent result", phase: "First win", drop_off: 0.05 },
      ],
    },
    expect: { anyOf: [["Board", "Steps", "FlowDiagram"]] },
  },
  {
    id: "site-map",
    shape: "map",
    question: "How should the marketing site be organized?",
    prompt: "Draw the site map for the Outpost marketing site with a rough wireframe of each page, so I can rearrange it.",
    datasets: {
      pages: [
        { page: "Home", path: "/", parent: null, sections: "hero, features, waitlist" },
        { page: "Product", path: "/product", parent: "Home", sections: "hero, screenshots, feature list" },
        { page: "Pricing", path: "/pricing", parent: "Home", sections: "plans, FAQ" },
        { page: "Compare", path: "/compare", parent: "Home", sections: "comparison table" },
        { page: "Sign up", path: "/register", parent: "Pricing", sections: "form" },
        { page: "Outpost vs Notion", path: "/compare/notion", parent: "Compare", sections: "table, call to action" },
      ],
    },
    expect: { components: ["Board"] },
  },
  {
    id: "budget-tool",
    shape: "tool",
    question: "What happens to leads if I move budget between campaigns?",
    prompt: "Give me a what-if tool: if I move daily budget from Performance Max into NFPA 70E Training, how many leads and what cost per lead should I expect?",
    datasets: {
      campaigns: [
        { campaign: "NFPA 70E Training", daily_budget: 104, cpl: 60, max_extra: 60 },
        { campaign: "Electrical Safety PMax", daily_budget: 46, cpl: 153, max_extra: 0 },
      ],
    },
    expect: { components: ["Slider"], anyOf: [["Stat"]] },
  },
  {
    id: "negatives-queue",
    shape: "queue",
    question: "Which search terms should be added as negative keywords?",
    prompt: "Review last month's search terms for the Arc Flash campaign and let me approve which ones to add as negatives.",
    datasets: {
      terms: [
        { term: "free arc flash training", searches: 48, cost: 112, leads: 0 },
        { term: "diy arc flash", searches: 21, cost: 64, leads: 0 },
        { term: "electrician jobs", searches: 33, cost: 58, leads: 0 },
        { term: "nfpa 70e pdf", searches: 40, cost: 51, leads: 0 },
        { term: "what is arc flash", searches: 12, cost: 25, leads: 1 },
        { term: "arc flash training near me", searches: 90, cost: 410, leads: 9 },
      ],
    },
    expect: { components: ["ApprovalList"] },
  },
  {
    id: "client-brief",
    shape: "brief",
    question: "What should I tell Acme on this month's call?",
    prompt: "Prepare a read-aloud brief for the Acme monthly call: the headline, what drove it, and the one decision I need from them.",
    datasets: { campaigns },
    expect: { components: ["Slides"] },
  },
];
