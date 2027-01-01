import Footer from '@/components/footer';
import MarketingHeader from '@/components/marketing-header';

type DocumentKind = 'privacy' | 'terms';

type LegalSection = {
    id: string;
    title: string;
    paragraphs: string[];
    bullets?: string[];
    after?: string[];
    /** Kentucky's KRS 355.2-316 asks for warranty disclaimers to be conspicuous. */
    conspicuous?: boolean;
};

type LegalDocument = {
    title: string;
    description: string;
    effectiveDate: string;
    lede: string;
    sections: LegalSection[];
};

type Props = {
    document: DocumentKind;
};

export const legalDocuments: Record<DocumentKind, LegalDocument> = {
    terms: {
        title: 'Terms of use',
        effectiveDate: 'December 31, 2026',
        description:
            'The terms that apply when you download, install, or use Outpost.',
        lede: 'These terms cover the Outpost website, the Outpost app for Mac, and the Outpost iPhone app, including agents, connected tools, and updates.',
        sections: [
            {
                id: 'agreement',
                title: '1. Your agreement with us',
                paragraphs: [
                    'These Terms of Use are an agreement between you and CraftedPath, LLC, the company that makes Outpost, referred to here as Outpost, we, or us. Outpost was called Orbit until December 2026, and these terms also cover copies that still use that name. By downloading, installing, or using Outpost, you agree to these terms. If you do not agree, do not install or use Outpost.',
                    'You must be at least 18 years old and able to enter a binding contract. If you use Outpost for a company or other organization, you confirm that you have authority to accept these terms for that organization. In that case, you and your organization are both responsible for compliance.',
                ],
            },
            {
                id: 'license',
                title: '2. Your license to use Outpost',
                paragraphs: [
                    "Outpost's own source code is available under the MIT License. You may use, copy, modify, and share it, including for commercial work, as long as you keep the copyright and license notice.",
                    'The app also includes components from other people under their own licenses and terms. One of them, the Claude Agent SDK, is not open source and is covered by its own terms from Anthropic. Those licenses and terms may set conditions on sharing a built copy of the app.',
                    'If these terms conflict with an open-source license, that license controls for the software it covers.',
                ],
            },
            {
                id: 'your-mac',
                title: '3. Your Mac, your accounts, and your data',
                paragraphs: [
                    'Outpost has no Outpost account. It runs on your Mac and keeps your workspace there, apart from the copies described below that you choose to send elsewhere. You are responsible for that Mac, for who can use it, and for backing up your data. We do not hold a copy of your workspace and cannot restore it if it is lost.',
                    'Outpost works with AI providers and other services through accounts, subscriptions, and API keys that you supply. You are responsible for keeping them secure, for following each provider\'s terms, and for any fees those providers charge. Agents can use a lot of model capacity, so watch your usage and spending limits with each provider.',
                    'If you set up cloud threads, Outpost runs those threads on machines in your own E2B account and copies project files there. You are responsible for that account and its charges, and for having the right to send those files to E2B. Spending figures and limits in Outpost are estimates. They can miss some costs, and work already running can go past a limit.',
                    'The iPhone app works with a Mac you pair it with. Anyone who can use a paired phone can read chats and direct agents on that Mac, so protect the phone and remove its pairing if you lose it.',
                ],
            },
            {
                id: 'ai-and-actions',
                title: '4. Agents and actions',
                paragraphs: [
                    'Outpost can send instructions and workspace context to AI models, MCP servers, websites, and other tools that you connect. When instructed and permitted, an agent may create content, change workspace data, edit files, run commands, control the browser and other apps on your Mac, send information, or take action in another service.',
                    'You decide which permissions an agent has. You are responsible for the permissions you grant, for your instructions, for your choice of tools and models, and for how you use the result. Review important actions before approving them, especially ones that send, publish, pay, or delete.',
                    'AI output can be inaccurate, incomplete, outdated, or unsuitable for your situation. Review important output before relying on it.',
                    "Do not use Outpost as the sole basis for decisions that affect a person's legal rights, health, safety, credit, employment, housing, insurance, or access to essential services. Those decisions require qualified human review and any process required by law.",
                ],
            },
            {
                id: 'your-content',
                title: '5. Your content',
                paragraphs: [
                    'You keep ownership of the prompts, records, documents, files, messages, instructions, and other material you put into Outpost. It stays on your Mac or goes to the services you choose. We do not receive it unless you send it to us, for example in a support email, and then we use it only to help you.',
                    "You confirm that you have the rights and permissions needed to use that content with Outpost and with the services you connect. Do not use content in a way that violates law, another person's rights, a duty of confidentiality, or an agreement that applies to you.",
                ],
            },
            {
                id: 'acceptable-use',
                title: '6. Acceptable use',
                paragraphs: [
                    'Use Outpost lawfully and with respect for other people, systems, and data. You may not use Outpost to:',
                ],
                bullets: [
                    'break the law, facilitate fraud, or cause harm;',
                    'access an account, computer, network, or data without authorization;',
                    'create or spread malware, or disrupt or attack our website or update server;',
                    'infringe intellectual property, privacy, publicity, or other rights;',
                    'send spam, harassment, threats, or deceptive communications; or',
                    'collect or expose sensitive personal information without a lawful basis and appropriate safeguards.',
                ],
            },
            {
                id: 'connected-services',
                title: '7. Connected services',
                paragraphs: [
                    'Outpost can work with third-party AI models, MCP servers, plugins, connector services, websites, and other integrations. Their own terms and privacy notices apply to their services. You decide which services to connect and what Outpost may exchange with them to carry out your instructions.',
                    'We do not control third-party services and are not responsible for their content, availability, security, pricing, or handling of data. Removing a connection stops future access through Outpost, but it may not delete data already sent to or stored by that service.',
                ],
            },
            {
                id: 'ownership',
                title: '8. Outpost materials and feedback',
                paragraphs: [
                    "We and our licensors own Outpost, including its software, design, documentation, name, and logo. These terms do not transfer ownership of Outpost or anyone else's material, and they do not give you a right to use the Outpost name or logo.",
                    'Nothing in these terms limits your rights under the MIT License or the licenses of the open-source components in Outpost.',
                    'If you send feedback or suggestions, you allow us to use them without restriction or payment. This does not give us ownership of your workspace content.',
                ],
            },
            {
                id: 'updates-and-changes',
                title: '9. Updates and changes to Outpost',
                paragraphs: [
                    'A downloaded copy of Outpost checks our update server and installs new versions when you restart it. Updates can add, change, or remove features. These terms apply to every version unless an update comes with different terms.',
                    'Outpost may include preview, beta, or experimental features. They may change, fail, lose data, or stop working without notice. Do not rely on them as your only copy of important information.',
                    'We may stop offering Outpost or its updates at any time. If we later offer paid plans, the order or plan terms will control price, billing, and any commitments that differ from these terms.',
                ],
            },
            {
                id: 'ending',
                title: '10. Ending these terms',
                paragraphs: [
                    'You may stop using Outpost at any time by deleting the app. Your rights under an open-source license end only as that license says.',
                    'Provisions that by their nature should continue will survive, including ownership, disclaimers, limits of liability, and responsibility for obligations incurred before these terms ended.',
                ],
            },
            {
                id: 'disclaimers',
                title: '11. Disclaimers',
                conspicuous: true,
                paragraphs: [
                    'To the fullest extent permitted by law, Outpost is provided "as is" and "as available." We disclaim implied warranties of merchantability, fitness for a particular purpose, title, and non-infringement. We do not promise that Outpost or AI output will be accurate, uninterrupted, secure, or error-free, or that content will never be lost.',
                    'Nothing in these terms limits a warranty or consumer right that law does not allow us to exclude.',
                ],
            },
            {
                id: 'liability',
                title: '12. Limits of liability',
                conspicuous: true,
                paragraphs: [
                    'To the fullest extent permitted by law, neither Outpost nor its owners, employees, contractors, or suppliers will be liable for indirect, incidental, special, consequential, exemplary, or punitive damages, or for lost profits, revenue, data, goodwill, or business opportunities, even if told that those losses were possible. That includes losses caused by actions an agent takes and fees charged by AI providers or connected services.',
                    'The total liability of all of us together for all claims arising out of or relating to Outpost will not exceed the greater of $100 or the amount you paid us for Outpost during the 12 months before the event giving rise to the claim.',
                    'These limits apply to every kind of claim, including breach of contract, breach of warranty, strict liability, and our own negligence or gross negligence. They apply even if a limited remedy fails of its essential purpose.',
                    'These limits do not apply to fraud, to willful or wanton misconduct, to injury to a person where the law does not allow a limit, or to any other liability that the law does not allow us to limit.',
                ],
            },
            {
                id: 'general',
                title: '13. Changes, governing law, and contact',
                paragraphs: [
                    'We may update these terms as Outpost changes or the law requires. We will post the revised terms and update the effective date. If a change materially reduces your rights, we will provide reasonable notice when required. Continued use after the new terms take effect means you accept them.',
                    'Before starting a formal dispute, you and Outpost agree to make a good-faith effort to resolve it informally for 30 days.',
                    'The laws of the Commonwealth of Kentucky and applicable United States federal law govern these terms and any dispute about them or Outpost, without regard to conflict of law rules. You and Outpost agree that the state and federal courts located in Kentucky have exclusive jurisdiction over those disputes, except that either of us may bring a qualifying claim in small claims court. If you are a consumer, this does not take away protections or a choice of court that the law where you live does not let you give up.',
                    'These terms are the entire agreement about Outpost unless a written order or separate agreement says otherwise. If one provision cannot be enforced, the rest remain in effect. A failure to enforce a provision is not a waiver.',
                    'Send questions or legal notices to support@outpost.computer. Say that your message concerns the Terms of Use so it reaches the right person.',
                ],
            },
        ],
    },
    privacy: {
        title: 'Privacy notice',
        effectiveDate: 'December 31, 2026',
        description:
            'What the Outpost website and apps collect, what stays on your Mac, and what goes to the services you connect.',
        lede: 'Outpost runs on your Mac. There is no Outpost account, and we do not store your workspace on our servers. This notice covers the little we do receive and where the rest of your data goes.',
        sections: [
            {
                id: 'scope',
                title: '1. Scope and responsibility',
                paragraphs: [
                    'This notice applies to the Outpost website, the Outpost app for Mac, and the Outpost iPhone app. Outpost was called Orbit until December 2026. CraftedPath, LLC, the company that makes Outpost, referred to here as Outpost, we, or us, is responsible for the personal information described in section 3.',
                    'Most of what you do in Outpost never reaches us. It stays on your devices or goes to services you chose. Those services handle your data under their own terms and privacy notices.',
                ],
            },
            {
                id: 'on-your-mac',
                title: '2. What stays on your Mac',
                paragraphs: [
                    'Outpost keeps your workspace in a local database on your Mac. That includes projects, Todos, records, documents, memory, skills, schedules, conversations, and agent output. We cannot see it, and we do not keep a copy.',
                    'API keys and sign-in tokens for the AI providers and services you connect are stored on your Mac and protected with the macOS Keychain where the system supports it. If you turn on certain cloud thread settings, a copy also goes to your E2B account, as section 7 explains. You do not create an Outpost account to use the app.',
                    'If you use dictation, speech is turned into text on your Mac. The audio is not sent anywhere or saved to disk. The first time you set it up, Outpost downloads a speech model from Hugging Face, which sees the usual request details, such as your IP address. The text goes wherever you dictate it, such as a chat with an AI provider.',
                    'The app does not send us usage analytics, crash reports, or any workspace content.',
                ],
            },
            {
                id: 'information-we-receive',
                title: '3. Information we receive',
                paragraphs: [
                    'We receive personal information in three situations:',
                ],
                bullets: [
                    'Visiting the website or downloading the app. Our hosting provider logs each request, including your IP address, browser and device details, the time, and the page or file requested. The website sets no cookies and runs no analytics or advertising trackers.',
                    'Checking for updates. A downloaded copy of Outpost contacts our update server shortly after it opens and every few hours after that, and downloads a new version when one exists. The server logs the same request details: your IP address, the time, and the file requested.',
                    'Writing to us. If you email us, we receive your email address, your message, and anything you attach.',
                ],
            },
            {
                id: 'how-we-use-information',
                title: '4. How we use information',
                paragraphs: ['We use the information in section 3 to:'],
                bullets: [
                    'serve the website and deliver downloads and updates;',
                    'keep the website and update server secure and investigate abuse;',
                    'answer support, privacy, and legal requests; and',
                    'comply with law and enforce our agreements.',
                ],
            },
            {
                id: 'legal-bases',
                title: '5. Legal bases for processing',
                paragraphs: [
                    'Where a law such as the GDPR requires a legal basis, we rely on our legitimate interests in running and securing the website and update server and in answering the people who write to us. We also process information when a legal obligation requires it.',
                ],
            },
            {
                id: 'ai-and-connections',
                title: '6. AI models and connected services',
                paragraphs: [
                    'You choose which AI providers Outpost uses and sign in to them with your own account or API key. When an agent runs, Outpost sends the prompt and the context the request needs to that provider. That can include workspace records, files, code, and web pages. The request goes from your Mac, or from your own cloud machine for a cloud thread. It does not pass through our servers.',
                    'The same applies to MCP servers, plugins, web search, and websites opened in the built-in browser. Outpost sends them what the task needs, and each one sees the usual request details, such as your IP address. Built-in web search sends your search queries to a search provider.',
                    "Each provider processes that information under its own terms and privacy notice. Review a provider's settings and policies before connecting it, especially before sending confidential or sensitive information.",
                ],
            },
            {
                id: 'cloud-threads',
                title: '7. Cloud threads',
                paragraphs: [
                    'Cloud threads are off until you connect your own E2B account. A thread you run in the cloud works on a machine in that account, not on ours. These go to E2B:',
                ],
                bullets: [
                    "a copy of the project's files and recent Git history, plus any ignored files and saved secrets that the project's cloud settings name;",
                    'the prompts, conversation, and output of that thread;',
                    'your Claude sign-in token, if you sign in to Claude Code on your cloud machine. It is kept on the machine and in a saved image in your E2B account; and',
                    "a temporary ChatGPT access token or your AI provider's API key, only if you turn on that setting. E2B stores it as a secret and adds it to requests to that provider.",
                ],
                after: [
                    "Merging or discarding a cloud thread's branch deletes its machine. Turning off the ChatGPT or API key setting deletes the stored copy. Outpost can only delete these while it can reach E2B, so check your E2B account if you need to be sure. E2B handles what it holds under its own terms and privacy notice.",
                ],
            },
            {
                id: 'iphone-app',
                title: '8. The iPhone app',
                paragraphs: [
                    'The iPhone app pairs with your Mac and shows its projects and chats. The two connect over your local network, Tailscale, or a relay that you host. What they send each other is end-to-end encrypted, so a relay cannot read it. A relay can see connection details, such as IP addresses and times.',
                    'The phone keeps its pairing keys in the iPhone Keychain and a copy of recent chats so they open quickly. Removing the paired Mac in the app deletes both. The camera is used to scan the pairing code.',
                    'If you allow notifications, your Mac sends them through Apple. They carry a device token, a general message such as "A run finished.", counts of running and waiting chats, and identifiers for the Mac and chat. They do not include what the chat says.',
                ],
            },
            {
                id: 'google-and-other-accounts',
                title: '9. Google and other accounts',
                paragraphs: [
                    'Outpost can work with Google Drive, Google Calendar, Gmail, Slack, and similar accounts through a connector service or MCP server that you set up with your own account. That service runs the sign-in with Google or the other provider and holds the access tokens. We do not receive those tokens or the files, events, and messages they unlock.',
                    'When a request needs that data, your Mac fetches it through the connector and sends the relevant parts to the AI model you chose for the conversation. To stop access, disconnect the account in Outpost or in the connector service. You can also remove access from the account itself, such as at https://myaccount.google.com/permissions for Google.',
                ],
            },
            {
                id: 'sharing',
                title: '10. When we share information',
                paragraphs: [
                    'We share the information in section 3 only with:',
                ],
                bullets: [
                    'the vendors that host the website, downloads, update server, and our email, under contract;',
                    'professional advisers, authorities, or other parties when reasonably necessary to comply with law, protect rights and safety, investigate abuse, or enforce an agreement; and',
                    'a buyer, investor, or successor in connection with a merger, financing, reorganization, or sale of all or part of the business, subject to appropriate safeguards.',
                ],
            },
            {
                id: 'sale-and-advertising',
                title: '11. Sale and targeted advertising',
                paragraphs: [
                    'We do not sell personal information. We do not share personal information for cross-context behavioral advertising, and we do not serve ads.',
                ],
            },
            {
                id: 'retention',
                title: '12. Retention and deletion',
                paragraphs: [
                    'Request logs from the website and update server are kept for a limited time for security and troubleshooting. We keep emails for as long as needed to answer you, maintain business records, and meet legal obligations.',
                    'Your workspace stays on your Mac until you delete it. Deleting a record in Outpost removes it from the local database. To remove everything, quit Outpost, move the app to the Trash, and delete the Orbit folder in ~/Library/Application Support. The folder keeps the name the app had before December 2026. Saved keys can be removed in Keychain Access.',
                    'Deleting data from Outpost does not delete copies already sent to an AI provider or connected service. Contact that provider separately when needed.',
                ],
            },
            {
                id: 'security',
                title: '13. Security',
                paragraphs: [
                    'Official builds of Outpost are signed with an Apple Developer ID and notarized by Apple, and updates are checked against that signature before they install. Connections to the website and update server use HTTPS.',
                    'Your workspace is as secure as the Mac it lives on. Protect your Mac with a password and disk encryption, keep API keys private, and review what an agent is allowed to do before granting it broad permissions. No software or service can guarantee absolute security.',
                ],
            },
            {
                id: 'rights',
                title: '14. Your choices and privacy rights',
                paragraphs: [
                    'Depending on where you live, you may have rights to know, access, correct, delete, or export personal information, and to object to or restrict certain processing. You may also complain to a data protection authority. We will not discriminate against you for exercising a legal privacy right.',
                    'To make a request about the information in section 3, email support@outpost.computer. We may need to verify your identity, and some information may be exempt or retained where law allows or requires it. For data held by an AI provider or connected service, contact that provider.',
                ],
            },
            {
                id: 'international',
                title: '15. International data transfers',
                paragraphs: [
                    'We operate from the United States, and our hosting provider runs servers in many countries. Website visits, downloads, update checks, and emails may be processed outside the country where you live. The AI providers and services you connect use their own transfer mechanisms.',
                ],
            },
            {
                id: 'children',
                title: '16. Children',
                paragraphs: [
                    'Outpost is not directed to children under 18, and we do not knowingly collect personal information from them. If you believe a child has provided personal information, contact us so we can review and delete it as appropriate.',
                ],
            },
            {
                id: 'updates-and-contact',
                title: '17. Updates and contact',
                paragraphs: [
                    'We may update this notice when our practices, the app, or legal obligations change. We will post the revised notice and update the effective date. We will provide additional notice when required by law.',
                    'For privacy questions or requests, email support@outpost.computer and say that your message is a privacy request.',
                ],
            },
        ],
    },
};

export default function Legal({ document }: Props) {
    const legalDocument = legalDocuments[document];

    return (
        <>
            <div className="outpost-home relative min-h-svh overflow-x-clip">
                <MarketingHeader />

                <main className="mx-auto max-w-3xl px-5 pt-14 pb-20 md:px-8 md:pt-20 lg:px-10">
                    <header className="max-w-2xl">
                        <p className="text-[11px] font-semibold tracking-[0.16em] text-[color:var(--outpost-muted)] uppercase">
                            Effective {legalDocument.effectiveDate}
                        </p>
                        <h1 className="mt-4 text-4xl font-semibold tracking-[-0.05em] sm:text-5xl">
                            {legalDocument.title}
                        </h1>
                        <p className="mt-5 text-base leading-7 text-[color:var(--outpost-ink-soft)] sm:text-lg">
                            {legalDocument.lede}
                        </p>
                    </header>

                    <nav
                        aria-label={`${legalDocument.title} sections`}
                        className="mt-10 border-y border-[var(--outpost-line)] py-5"
                    >
                        <ol className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
                            {legalDocument.sections.map((section) => (
                                <li key={section.id}>
                                    <a
                                        href={`#${section.id}`}
                                        className="text-[color:var(--outpost-ink-soft)] underline decoration-[var(--outpost-line)] underline-offset-4 transition hover:text-[color:var(--outpost-ink)]"
                                    >
                                        {section.title}
                                    </a>
                                </li>
                            ))}
                        </ol>
                    </nav>

                    <article className="mt-12 space-y-12">
                        {legalDocument.sections.map((section) => (
                            <section
                                key={section.id}
                                id={section.id}
                                className="scroll-mt-8"
                            >
                                <h2 className="text-xl font-semibold tracking-[-0.025em]">
                                    {section.title}
                                </h2>
                                <div
                                    className={`mt-4 space-y-4 text-[15px] leading-7 ${section.conspicuous ? 'font-semibold text-[color:var(--outpost-ink)]' : 'text-[color:var(--outpost-ink-soft)]'}`}
                                >
                                    {section.paragraphs.map((paragraph) => (
                                        <p key={paragraph}>{paragraph}</p>
                                    ))}
                                    {section.bullets && (
                                        <ul className="list-disc space-y-2 pl-5 marker:text-[color:var(--outpost-muted)]">
                                            {section.bullets.map((bullet) => (
                                                <li key={bullet}>{bullet}</li>
                                            ))}
                                        </ul>
                                    )}
                                    {section.after?.map((paragraph) => (
                                        <p key={paragraph}>{paragraph}</p>
                                    ))}
                                </div>
                            </section>
                        ))}
                    </article>
                </main>

                <Footer />
            </div>
        </>
    );
}
