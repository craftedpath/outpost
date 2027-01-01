import { downloadRequirements } from '@/lib/download';

/** One "X alternative" page. Facts about the other product come from its own site and docs. */
export type Comparison = {
    slug: string;
    /** The other product's name, as it appears in the table and lists. */
    name: string;
    title: string;
    description: string;
    heading: string;
    lede: string;
    /** The AppScene step shown under the introduction. */
    scene: number;
    sections: { title: string; paragraphs: string[] }[];
    /** Row name, Outpost, the other product. */
    rows: [string, string, string][];
    outpostIf: string[];
    otherIf: string[];
    /** The last step under "Try it on a repo you already have." */
    move: string;
    questions: [string, string][];
    sources: [string, string][];
    /** When the sources were last read. Recheck them, then change it. */
    checked: string;
    legal: string;
};

/** Outpost's side of the table, so a product change is one edit. */
const outpost = {
    computers: 'Mac only, with macOS 13 or later on Apple silicon',
    phone: 'An iPhone app you build from source',
    agents: 'Claude Code, Codex and Google Antigravity, plus API keys for OpenRouter, Anthropic, OpenAI, Google and others',
    todos: 'Built in, with due dates and priorities. Start an agent from any Todo',
    memory: 'Saved per Project, and every model you use reads the same notes',
    git: 'Worktrees, diffs, commits, pushes and GitHub pull requests',
    machines: 'Optional cloud threads on your own E2B account',
    usage: 'The app sends us no usage analytics',
    price: 'Free, with MIT-licensed source',
};
const plans: [string, string] = ['Can I use my Claude or ChatGPT plan?', 'Yes, in both apps. Outpost runs the copy of Claude Code or Codex installed on your Mac, signed in with your own plan.'];
const storage: [string, string] = ['Where does my work live?', 'Projects, Todos, memory and chat history stay in a database on your Mac. When an agent runs, the prompt and the files it needs go to the AI provider you chose.'];

const t3Docs = 'https://github.com/pingdotgg/t3code/blob/main/docs/user';

export const comparisons: Comparison[] = [
    {
        slug: 't3-code-alternative',
        name: 'T3 Code',
        title: 'T3 Code alternative for Mac | Outpost',
        description: 'Compare Outpost and T3 Code on agents, Todos, memory, Git, platforms and privacy. Both are free and open source. See which one fits how you work.',
        heading: 'A T3 Code alternative for Mac.',
        lede: 'T3 Code gives your coding agents one fast interface on almost any device. Outpost runs Claude Code and Codex too, and adds the work around the code: Projects, Todos and a memory every model shares. It only runs on a Mac.',
        scene: 0,
        sections: [{
            title: 'Start from the Todo.',
            paragraphs: [
                "In T3 Code, you open a thread and describe the task. Outpost has that too, but it also keeps the list. Today shows what is due across your Projects. Press the arrow on a Todo and an agent starts on it with that Project's files and notes.",
                'Correct an agent once and Outpost can save the lesson to the Project. The next thread reads it, even if you have switched from Claude to GPT.',
            ],
        }],
        rows: [
            ['Computers', outpost.computers, 'macOS, Windows, Linux and the web'],
            ['Phone', outpost.phone, 'iPhone and Android apps in the app stores'],
            ['Agents and models', outpost.agents, 'Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi, Muse Code, fx, GitHub Copilot and any ACP agent'],
            ['Todos', outpost.todos, 'No Todo list in its docs. Work is organized as threads in projects'],
            ['Memory', outpost.memory, 'No shared memory in its docs. Each agent keeps its own'],
            ['Scheduled work', 'Yes', 'Yes, plus multi-step workflows in Labs'],
            ['Built-in browser', 'Yes', 'Yes'],
            ['Git', outpost.git, 'The same, plus GitLab, Bitbucket, Azure DevOps, Gitea and more'],
            ['Other machines', outpost.machines, 'Any computer or server you own, over your network, Tailscale or T3 Connect'],
            ['Usage data', outpost.usage, 'Sends usage events with hashed IDs by default. You can turn them off'],
            ['Price and license', outpost.price, 'Free, with MIT-licensed source'],
        ],
        outpostIf: [
            'You want your Todos, notes and code threads in one app.',
            'You run client or product work that is more than code.',
            'You switch between models and want them to share the same memory.',
            'You work on a Mac with Apple silicon.',
        ],
        otherIf: [
            'You use Windows, Linux or an Intel Mac.',
            'You want an Android app, or an iPhone app from the App Store.',
            'You run agents on several computers or servers.',
            'You use OpenCode, Grok Build, Kiro or GitHub Copilot.',
        ],
        move: 'Your code stays where it is, so you can keep T3 Code installed and try both on one repository. Old threads do not carry over.',
        questions: [
            ['Is Outpost a fork of T3 Code?', 'No. Outpost is a separate app with its own code. Both are open source under the MIT license.'],
            plans,
            ['Does Outpost run on Windows or Linux?', `No. Outpost requires ${downloadRequirements}. T3 Code runs on all three systems.`],
            storage,
        ],
        sources: [
            ['README', 'https://github.com/pingdotgg/t3code'],
            ['FAQ', `${t3Docs}/faq.md`],
            ['source control docs', `${t3Docs}/source-control.md`],
            ['scheduled task docs', `${t3Docs}/project-settings.md`],
        ],
        checked: 'December 30, 2026',
        legal: 'T3 Code is a trademark of T3 Tools, Inc.',
    },
    {
        slug: 'conductor-alternative',
        name: 'Conductor',
        title: 'Conductor alternative for Mac | Outpost',
        description: 'Conductor is now part of Meta. Compare it with Outpost, an open-source Mac app for Claude Code and Codex with Projects, Todos and shared memory.',
        heading: 'A Conductor alternative you can fork.',
        lede: 'Conductor and Outpost are both Mac apps that run Claude Code and Codex on separate branches. Conductor is strong on teams and cloud work. Outpost is open source, needs no account, and keeps your Projects, Todos and memory beside the code.',
        scene: 3,
        sections: [
            {
                title: 'Conductor is part of Meta now.',
                paragraphs: [
                    'Conductor first said its cloud product would shut down after the move. It has since crossed that out and says it will keep developing Conductor. The app still works and still gets updates, so you do not have to leave.',
                    'If you would rather not depend on what one company decides next, Outpost is MIT-licensed. The source is public, your workspace is a file on your Mac, and you can build your own copy.',
                ],
            },
            {
                title: 'Memory that outlasts the branch.',
                paragraphs: ['Conductor is built around workspaces. Each one is a branch that you review, merge and archive. In Outpost, a branch belongs to a Project, and the Project keeps its Todos, documents and lessons after the merge. Every model reads the same notes.'],
            },
        ],
        rows: [
            ['Computers', outpost.computers, 'Mac only. Windows and Linux are not available yet'],
            ['Phone', outpost.phone, 'An iPhone app that can control workspaces on your Mac'],
            ['Agents and models', outpost.agents, 'Claude Code, Codex, Cursor, OpenCode, Muse Code and Antigravity'],
            ['Todos', outpost.todos, 'A checklist inside each workspace that blocks merging until it is done'],
            ['Memory', outpost.memory, 'No shared memory in its docs'],
            ['Scheduled work', 'Yes', 'Yes, as routines that can also start from GitHub or a webhook'],
            ['Git', outpost.git, 'Worktrees, diffs, checks and GitHub pull requests. Other Git hosts work in local workspaces'],
            ['Working with a team', 'No. Outpost is for one person', 'Yes. Teammates can share cloud workspaces and prompt agents together'],
            ['Cloud', outpost.machines, 'Conductor Cloud, on Pro, Team and Enterprise plans'],
            ['Account', 'None', 'A Conductor account for cloud workspaces and phone control'],
            ['Usage data', outpost.usage, 'Collects feature usage and crash logs. Local chats stay on your Mac'],
            ['Price and license', outpost.price, 'The local app is free. The software is proprietary'],
        ],
        outpostIf: [
            'You want an open-source app that you can change.',
            'You want your whole workspace in a file on your Mac.',
            'You plan the work and write the code in the same place.',
            'You want to add models through OpenRouter or your own API keys.',
        ],
        otherIf: [
            'Your team wants to share workspaces and prompt agents together.',
            'You want cloud machines without setting up your own account for them.',
            'You use Cursor or OpenCode as your agent.',
            'You want an iPhone app that is ready to install.',
        ],
        move: 'Push or merge the branches you want to keep, then open the repository in Outpost. Conductor chats do not carry over, so export them first in Settings, under Account.',
        questions: [
            ['Is Conductor shutting down?', 'No. Conductor joined Meta and first planned to close Conductor Cloud, then changed that plan. Its announcement now says the team is still developing Conductor.'],
            plans,
            ['Does Outpost use Git worktrees?', 'Yes. A thread can work on its own branch in its own worktree. You turn that on for each folder, then review the diff and merge from the app.'],
            storage,
        ],
        sources: [
            ['announcement', 'https://www.conductor.build/announcement'],
            ['docs', 'https://www.conductor.build/docs'],
            ['cloud FAQ', 'https://www.conductor.build/docs/cloud/faq'],
            ['privacy page', 'https://www.conductor.build/docs/reference/privacy'],
        ],
        checked: 'December 30, 2026',
        legal: 'Conductor is made by Meta.',
    },
    {
        slug: 'paradev-alternative',
        name: 'Paradev',
        title: 'Paradev (Superset) alternative for Mac | Outpost',
        description: 'Compare Outpost with Paradev, formerly Superset, on agents, schedules, tasks, memory, platforms and price. Both are open source under the MIT license.',
        heading: 'A Paradev alternative for Mac.',
        lede: 'Paradev, called Superset until October 2026, runs almost any command-line agent in parallel. Outpost supports fewer agents, but schedules are free, there is no account, and every model shares one memory for each Project.',
        scene: 4,
        sections: [
            {
                title: 'Schedules without a subscription.',
                paragraphs: [
                    "Paradev's free plan covers local workspaces, the desktop app and the command line. Automations, the phone app and remote access start with Pro, at $20 a month or $16 a month billed yearly.",
                    'Outpost has no paid plan. Schedule a morning brief or a nightly check, and it runs on your Mac while Outpost is open. You pay your AI provider, and E2B if you use cloud threads.',
                ],
            },
            {
                title: 'One memory for each Project.',
                paragraphs: ['Both apps have tasks you can hand to an agent. Outpost also keeps what the agents learn. Tell Claude how you want pricing pages built, and GPT follows the same note next week.'],
            },
        ],
        rows: [
            ['Computers', outpost.computers, 'macOS on Apple silicon and Intel, plus an experimental Linux build'],
            ['Phone', outpost.phone, 'iPhone and Android apps, with Pro'],
            ['Agents and models', outpost.agents, 'Claude Code, Codex, OpenCode, Cursor Agent, Gemini, Amp and any other command-line agent'],
            ['Todos', outpost.todos, 'Built-in tasks with a board, plus Linear and GitHub issues. Start an agent from any task'],
            ['Memory', outpost.memory, 'No shared memory in its docs'],
            ['Scheduled work', 'Yes, free', 'Yes, with Pro. Can also start from Slack, Linear, Sentry, GitHub or a webhook'],
            ['Built-in browser', 'Yes', 'Yes'],
            ['Git', outpost.git, 'Worktrees, diffs, checks and GitHub pull requests'],
            ['Other machines', outpost.machines, 'Remote access and cloud workspaces, on paid plans'],
            ['Usage data', outpost.usage, 'Its privacy policy covers feature usage, tied to your account'],
            ['Price and license', outpost.price, 'Free for one person working locally. Pro is $20 a month. MIT-licensed source'],
        ],
        outpostIf: [
            'You want schedules without a monthly plan.',
            'You switch between models and want them to share the same memory.',
            'You keep client notes, documents and code in one place.',
            'You do not want to create an account.',
        ],
        otherIf: [
            'You use an agent that Outpost does not support, such as Amp or Cursor.',
            'You have an Intel Mac.',
            'You want agents to start from Slack, Linear or Sentry.',
            'You work with a team, or want a phone app that is ready to install.',
        ],
        move: 'Push or merge the branches you want to keep, then open the repository in Outpost. You can keep Paradev installed while you try it. Old sessions do not carry over.',
        questions: [
            ['Is Paradev the same as Superset?', 'Yes. The Superset app for coding agents was renamed Paradev in October 2026. It is not related to Apache Superset, the data dashboard tool.'],
            plans,
            ['Is Outpost really free?', 'Yes. There is no paid plan and the source is MIT-licensed. Your AI provider may charge for a subscription or usage.'],
            storage,
        ],
        sources: [
            ['README', 'https://github.com/ParadevAI/Paradev'],
            ['pricing', 'https://paradev.com/pricing'],
            ['task docs', 'https://docs.paradev.com/tasks'],
            ['privacy policy', 'https://paradev.com/privacy'],
        ],
        checked: 'December 30, 2026',
        legal: 'Paradev is made by Superset Inc.',
    },
    {
        slug: 'emdash-alternative',
        name: 'Emdash Classic',
        title: 'Emdash alternative for Mac | Outpost',
        description: 'Emdash is moving to a cloud product for teams. Compare its desktop app, Emdash Classic, with Outpost, a free and open-source Mac app for one person.',
        heading: 'An Emdash alternative that stays on your Mac.',
        lede: 'Emdash is building version 2.0, a cloud product for teams. Its open-source desktop app is now called Emdash Classic. Outpost is a free desktop app for one person, and the desktop is where its new features go.',
        scene: 1,
        sections: [
            {
                title: 'Emdash Classic still works.',
                paragraphs: [
                    'You can keep using it. Emdash says Classic stays open source and will keep getting fixes, but new development has moved to 2.0, which is in early access.',
                    'If you picked Emdash because it ran on your own computer, compare Outpost before you decide on 2.0.',
                ],
            },
            {
                title: 'More than a list of branches.',
                paragraphs: ["Emdash Classic brings in issues from trackers like Linear and Jira. Outpost keeps the list itself. Todos sit in a Project with its documents, schedules and memory, and an agent can open the page, test it and check off each step."],
            },
        ],
        rows: [
            ['Computers', outpost.computers, 'macOS, Windows and Linux'],
            ['New features', 'Added to the Mac app', 'Classic gets fixes. New work goes into Emdash 2.0'],
            ['Agents and models', outpost.agents, '34 command-line agents, including Claude Code, Codex, Cursor, Amp, OpenCode and GitHub Copilot'],
            ['Todos', outpost.todos, 'Start tasks from Linear, Jira, GitHub, Notion, Asana and other trackers'],
            ['Memory', outpost.memory, 'No shared memory in its docs. It has a library of prompts and skills'],
            ['Scheduled work', 'Yes', 'Yes'],
            ['Built-in browser', 'Yes', 'Yes'],
            ['Git', outpost.git, 'Worktrees, diffs, checks and GitHub pull requests'],
            ['Other machines', outpost.machines, 'Your own machines over SSH'],
            ['Usage data', outpost.usage, 'Sends usage events by default. You can turn them off'],
            ['Price and license', outpost.price, 'Free, with Apache 2.0-licensed source'],
        ],
        outpostIf: [
            'You want a desktop app that still gets new features.',
            'You work alone and do not need a team product.',
            'You want Todos, documents and memory beside the code.',
            'You work on a Mac with Apple silicon.',
        ],
        otherIf: [
            'You use Windows, Linux or an Intel Mac.',
            'You run agents on your own servers over SSH.',
            'Your tasks already live in Jira, Linear, Notion or Asana.',
            'You want Emdash 2.0 for your team.',
        ],
        move: 'Push or merge the branches you want to keep, then open the repository in Outpost. You can keep Emdash installed while you try it. Old conversations do not carry over.',
        questions: [
            ['Is Emdash discontinued?', 'No. The desktop app was renamed Emdash Classic in November 2026. It stays open source and gets fixes while the team builds Emdash 2.0.'],
            plans,
            ['Does Outpost run on Windows or Linux?', `No. Outpost requires ${downloadRequirements}. Emdash Classic runs on all three systems.`],
            storage,
        ],
        sources: [
            ['2.0 announcement', 'https://emdash.com/blog/whats-next-for-emdash'],
            ['README', 'https://github.com/generalaction/emdash'],
            ['docs', 'https://emdash.com/docs'],
            ['telemetry page', 'https://emdash.com/docs/telemetry'],
        ],
        checked: 'December 30, 2026',
        legal: 'Emdash is made by General Action.',
    },
];
