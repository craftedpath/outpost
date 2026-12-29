import {
    AlertCircle, ArrowLeft, ArrowRight, ArrowUp, Briefcase, Calendar, CalendarDays, Check, CheckCircle2,
    ChevronDown, Circle, CircleDashed, Clock, FileCode2, Flag, Globe, History, House, Images, Layers,
    MoreHorizontal, PanelLeft, Plus, Puzzle, ShieldCheck,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { DomeMark } from '../../../../desktop/src/DomeMark.jsx';

export type SceneState = { beat: number; t: number };

const rail = [House, Calendar, History, Briefcase, Layers, Images, Puzzle];
const railFor = [1, 0, 0, 0, 2];

const groups = [
    { project: 'Website launch', todos: [['pricing', 'Fix the pricing page on phones', 'High', 'Today'], ['email', 'Draft launch email', 'Normal', 'Thu']] },
    { project: 'Client portal', todos: [['agenda', 'Send kickoff agenda', 'High', 'Yesterday'], ['contract', 'Review the contract', 'Normal', 'Today']] },
];

const plan = ['Open the pricing page at 390 px', 'Find what overflows', 'Rebuild the table in Pricing.tsx', 'Run the build'];

const diff = [
    [' ', '<section id="pricing">'],
    ['-', '  <div className="flex w-[720px]">'],
    ['+', '  <div className="grid gap-4 md:grid-cols-3">'],
    [' ', '    {plans.map((plan) => ('],
    ['-', '      <Plan className="text-xs" {...plan} />'],
    ['+', '      <Plan key={plan.id} {...plan} />'],
    [' ', '    ))}'],
    [' ', '  </div>'],
];

function Say({ on, children, me = false }: { on: boolean; children: ReactNode; me?: boolean }) {
    return <div className={`nx-say ${me ? 'is-me' : ''}`} data-on={on}>{children}</div>;
}

function Composer({ model = 'Claude Opus 5.5' }: { model?: string }) {
    return (
        <div className="nx-composer">
            <p>Message harbor-coffee</p>
            <div><Plus size={17} /><ShieldCheck size={16} /><span><strong>{model}</strong> Medium <ChevronDown size={12} /></span><i><ArrowUp size={14} strokeWidth={2.6} /></i></div>
        </div>
    );
}

function Today({ t }: { t: number }) {
    const running = t >= 0.7;
    return (
        <div className="nx-today">
            <div className="nx-summary">
                <span><AlertCircle size={13} /><b>1</b> overdue</span><span><Clock size={13} /><b>2</b> due today</span><span><CalendarDays size={13} /><b>1</b> this week</span>
            </div>
            {groups.map(({ project, todos }) => (
                <div key={project} className="nx-group">
                    <p><strong>{project}</strong><small>{todos.length}</small></p>
                    {todos.map(([id, title, priority, due]) => {
                        const active = id === 'pricing' && running;
                        return (
                            <div key={id} className={`nx-row ${active ? 'is-running' : ''}`}>
                                <span className="nx-row-in">
                                    <span className="nx-row-title">{title}<small>{active ? 'Opening the page at 390 px' : ''}</small></span>
                                    <span className="nx-row-priority"><Flag size={12} fill="currentColor" className={priority === 'High' ? 'is-high' : ''} />{priority}</span>
                                    <span className="nx-row-status">{active ? <DomeMark small working /> : <i className={due === 'Yesterday' ? 'is-late' : ''} />}</span>
                                    <span className="nx-row-due">{due}</span>
                                    <span className="nx-row-go" data-cursor={id === 'pricing' ? 'run' : undefined}><ArrowRight size={15} /></span>
                                </span>
                            </div>
                        );
                    })}
                </div>
            ))}
        </div>
    );
}

function Plan({ t }: { t: number }) {
    const done = Math.min(plan.length, Math.floor(t * 5.2));
    const finished = done === plan.length;
    return (
        <div className="nx-plan">
            <p>{finished ? <CheckCircle2 size={16} className="is-done" /> : <DomeMark small working />}<strong>{finished ? 'Done · 4 steps' : 'Working on it…'}</strong><small>{done} of 4</small></p>
            <ul>
                {plan.map((step, index) => (
                    <li key={step} className={index < done ? 'is-done' : index === done ? 'is-now' : ''}>
                        {index < done ? <Check size={14} strokeWidth={2.6} /> : index === done ? <Circle size={14} /> : <CircleDashed size={14} />}{step}
                    </li>
                ))}
            </ul>
        </div>
    );
}

function Preview({ fixed }: { fixed: boolean }) {
    return (
        <div className="nx-preview">
            <div className="nx-url"><Globe size={12} />localhost:3000/pricing</div>
            <div className="nx-phone" data-fixed={fixed}>
                <b>Harbor Coffee</b>
                <h4>Fresh beans, on your schedule.</h4>
                <div className="nx-plans">
                    {[['Weekly', '$18'], ['Every two weeks', '$20'], ['Monthly', '$22']].map(([name, price], index) => (
                        <div key={name}><span>{name}</span><strong>{price}</strong><em>{index === 0 ? 'Start weekly' : 'Choose'}</em></div>
                    ))}
                </div>
            </div>
        </div>
    );
}

function Diff() {
    return (
        <div className="nx-diff">
            <p><FileCode2 size={13} />src/Pricing.tsx<span><b>+2</b> <s>-2</s></span></p>
            <pre>{diff.map(([kind, code], index) => <code key={index} className={kind === '+' ? 'is-in' : kind === '-' ? 'is-out' : ''}><i>{index + 41}</i><u>{kind}</u>{code}</code>)}</pre>
        </div>
    );
}

function Ask({ t }: { t: number }) {
    const picked = t >= 0.72;
    return (
        <div className="nx-ask">
            <p>Push this commit to main?</p>
            <code>git push origin main</code>
            {['Allow once', 'Allow for this chat', 'Deny'].map((label, index) => (
                <span key={label} data-cursor={index ? undefined : 'allow'} className={picked && !index ? 'is-picked' : ''}><kbd>{'ABC'[index]}</kbd>{label}{picked && !index ? <Check size={14} strokeWidth={2.6} /> : null}</span>
            ))}
        </div>
    );
}

function Memory({ saved }: { saved: boolean }) {
    return (
        <div className="nx-memory">
            <h4>Website launch memory</h4>
            <p>Outpost reads these in every thread linked to Website launch.</p>
            <div className="nx-memory-new" data-on={saved}><div><span>Stack pricing on phones. Never shrink the text.<small>Feedback</small></span></div></div>
            <span>We launch March 3 at 9 AM Eastern.<small>Always loaded · Project</small></span>
            <span>Use the staging site for reviews.<small>Reference</small></span>
            <span>Write headlines in sentence case.<small>Feedback</small></span>
        </div>
    );
}

function Schedule({ t }: { t: number }) {
    return (
        <div className="nx-schedule">
            <h4>Morning brief<em>Active</em></h4>
            <p>Read my Todos and overnight threads. Tell me what needs me first.</p>
            <div><span>Repeats</span><strong>Every weekday</strong></div>
            <div><span>Time</span><strong>8:30 AM</strong></div>
            <div><span>Project</span><strong>Website launch</strong></div>
            <div><span>Last run</span><strong>{t > 0.3 ? 'Today at 8:30 AM' : 'Yesterday at 8:30 AM'}</strong></div>
        </div>
    );
}

export default function AppScene({ beat, t }: SceneState) {
    const pane = (index: number, children: ReactNode, className = '') => <div className={`nx-pane ${className}`} data-on={beat === index} inert>{children}</div>;
    const title = beat === 0 ? 'Today' : beat === 4 ? 'Morning brief' : 'Fix the pricing page on phones';
    return (
        <div className="nx-app" data-beat={beat} aria-hidden="true">
            <div className="nx-bar">
                <span className="nx-lights"><i /><i /><i /></span>
                <span className="nx-nav"><ArrowLeft size={15} /><ArrowRight size={15} /><PanelLeft size={15} /></span>
                <strong key={title}>{title}</strong><MoreHorizontal size={16} />
            </div>
            <div className="nx-body">
                <div className="nx-rail">
                    {rail.map((Icon, index) => <span key={index} className={railFor[beat] === index ? 'is-on' : ''}><Icon size={18} /></span>)}
                </div>
                <div className="nx-main">
                    {pane(0, <Today t={beat ? 1 : t} />)}
                    {pane(1, <>
                        <div className="nx-thread"><Say on me>Fix the pricing page on phones.</Say><Plan t={beat > 1 ? 1 : beat < 1 ? 0 : t} /><Say on={beat > 1 || t > 0.84}>The table was wider than the screen. Plans now stack on phones, and the build passed.</Say></div><Composer />
                    </>, 'is-split')}
                    {pane(2, <>
                        <div className="nx-thread"><Say on>The fix is two lines in Pricing.tsx. Desktop looks the same as before.</Say></div><Ask t={beat === 2 ? t : beat > 2 ? 1 : 0} />
                    </>, 'is-split')}
                    {pane(3, <>
                        <div className="nx-thread"><Say on>Pushed to main. The Todo is done.</Say><Say on={beat === 3 && t > 0.16} me>Always stack pricing on phones. Never shrink the text to fit.</Say><Say on={beat === 3 && t > 0.44}>Saved to Website launch. I'll follow it on every page in this Project.</Say></div><Composer />
                    </>, 'is-split')}
                    {pane(4, <>
                        <div className="nx-thread">
                            <Say on={t > 0.14}><b>Good morning.</b> The pricing fix is on main. Three Todos are left this week.</Say>
                            <Say on={t > 0.34}><b>Needs you first.</b> The kickoff agenda is two days late. I drafted it for your review.</Say>
                            <Say on={t > 0.54}><b>Later today.</b> The contract for Client portal, then the launch email.</Say>
                        </div><Composer model="GPT-6.1 Sol" />
                    </>, 'is-split')}
                    <div className="nx-side" data-open={beat > 0}>
                        <div data-on={beat <= 1}><Preview fixed={beat > 1 || (beat === 1 && t > 0.6)} /></div>
                        <div data-on={beat === 2}><Diff /></div>
                        <div data-on={beat === 3}><Memory saved={beat > 3 || (beat === 3 && t > 0.44)} /></div>
                        <div data-on={beat === 4}><Schedule t={t} /></div>
                    </div>
                </div>
            </div>
            <svg className="nx-cursor" viewBox="0 0 20 20" width="22" height="22"><path d="M4 2.5v13.2l3.5-3.2 2.1 4.9 2.5-1.1-2.1-4.8h4.8z" fill="#f2f1ed" stroke="#040505" strokeWidth="1.2" strokeLinejoin="round" /></svg>
        </div>
    );
}
