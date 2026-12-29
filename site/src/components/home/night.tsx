import { useEffect, useRef, useState } from 'react';
import AppScene from './app-scene';
import { ease, mix } from './ease';
import { createLight, type Rover } from './station/light';
import routes from './station/renders/routes.json';
import { still as picture, surface } from './station/scenes';

/** `scene` is the step AppScene shows. */
const beats = [
    { tab: 'Sundown', title: 'Hand it off before you go.', body: 'Today gathers what’s due across your Projects. Pick a Todo, and an agent starts on it with that Project’s files and notes.', scene: 0 },
    { tab: 'Overnight', title: 'The light stays on.', body: 'Leave your Mac awake and the work keeps going. Agents open the page, find what breaks, and check off each step.', scene: 1 },
    { tab: '2 AM', title: 'It knocks before it ships.', body: 'You choose what needs your approval. When an agent gets there, it stops and waits for your answer.', scene: 2 },
    { tab: 'Sunrise', title: 'Review it over coffee.', body: 'Schedule a morning brief. It tells you what’s finished, what’s waiting on you, and what to look at first.', scene: 4 },
];
/** Scroll distances, in screens. */
const START = 0.1;
const BEAT = 0.95;
const LENGTH = START + BEAT * beats.length;

// The light through the night: [screens scrolled, sunset, sunrise, sky, station, red light].
const sky = [
    [0, 1.25, 0, 0.09, 0.9, 0.12],
    [START + BEAT * 0.5, 0.85, 0, 0.09, 0.9, 0.1],
    [START + BEAT + 0.15, 0, 0, 0.13, 1.15, 0.1],
    [START + BEAT * 2 + 0.05, 0, 0, 0.075, 0.85, 1.9],
    [START + BEAT * 2.85, 0, 0, 0.08, 0.85, 1.9],
    [START + BEAT * 3.45, 0, 1, 0.05, 0.3, 0.12],
    [LENGTH, 0, 1.12, 0.06, 0.15, 0.1],
];

/** One night at the station. Scrolling moves the clock, and the app shows the work at each hour. */
export default function Night() {
    const root = useRef<HTMLElement>(null);
    const [scene, setScene] = useState({ beat: 0, t: 0 });
    const [out, setOut] = useState(false);
    const [still, setStill] = useState(false);
    const dark = useRef(false);
    dark.current = out;
    const light = useRef<ReturnType<typeof createLight>>(undefined);
    const redraw = useRef(() => {});

    useEffect(() => {
        const query = matchMedia('(prefers-reduced-motion: reduce)');
        const update = () => setStill(query.matches);
        update();
        query.addEventListener('change', update);
        return () => query.removeEventListener('change', update);
    }, []);

    useEffect(() => {
        const el = root.current!;
        const view = el.querySelector<HTMLElement>('.op-view')!;
        const frame = el.querySelector<HTMLElement>('.op-window')!;
        const fit = el.querySelector<HTMLElement>('.op-fit')!;
        const door = el.querySelector<HTMLElement>('.op-door')!;
        const stars = Array.from(el.querySelectorAll<HTMLElement>('.op-stars'));
        let render: Awaited<ReturnType<typeof createLight>> = null;
        let raf = 0;
        let before = 0;
        let clock = 0;
        let visible = false;
        let up = still ? 9 : 0;
        let power = 1;
        const lean = { x: 0, y: 0, tx: 0, ty: 0 };

        function draw(now: number) {
            const [w, h] = [view.clientWidth, view.clientHeight];
            const phone = w < 800;
            const step = Math.max(0, Math.min(0.05, (now - before) / 1000));
            before = now;
            if (render) up += step;
            clock += step;
            power = still ? Number(!dark.current) : power + ((dark.current ? 0 : 1) - power) * (1 - Math.exp(-step * 9));
            // Reduced motion shows one picture, at the overnight hour.
            const s = still ? START + BEAT * 1.2 : Math.max(0, scrollY - el.offsetTop) / h;

            const next = Math.max(1, sky.findIndex(([at]) => at >= s));
            const to = s >= LENGTH ? sky[sky.length - 1] : sky[next];
            const from = sky[Math.max(0, sky.indexOf(to) - 1)];
            const go = ease(from[0], to[0], s);
            const [, dusk, dawn, fill, lamps, red] = from.map((value, index) => mix(value, to[index], go));

            // The door comes on first, then the last of the sun.
            const lit = ease(0.15, 0.32, up) * (up < 0.55 ? 0.55 + 0.45 * Math.sign(Math.sin(up * 60)) : 1);
            const day = ease(0.3, 1.6, up);
            const pulse = 0.5 + 0.5 * Math.cos(clock * 2.6);

            lean.x += (lean.tx - lean.x) * (1 - Math.exp(-step * 5));
            lean.y += (lean.ty - lean.y) * (1 - Math.exp(-step * 5));
            // The station holds the right side of the page. Phones look straight at the door.
            const wide = phone ? Math.max(w * 2.1, h * 0.85) : Math.max(w, h * surface.shape) * mix(1.02, 1.07, ease(0, LENGTH, s));
            const tall = wide / surface.shape;
            const x = phone ? w / 2 - wide * 0.685 : (w - wide) * 0.72;
            const y = phone ? h - tall * 0.985 : h - tall * 0.992;
            const rovers: Rover[] = routes.map((route, index) => {
                const trip = (clock * 0.011 * (index === 2 ? 1.3 : 1) + index * 0.31 + 0.12) % 1;
                // Out and back again.
                const along = (1 - Math.abs(trip * 2 - 1)) * (route.length - 1.001);
                const i = Math.floor(along);
                const [a, b] = [route[i], route[i + 1]];
                const f = along - i;
                return { x: mix(a[0], b[0], f), y: mix(a[1], b[1], f), z: mix(a[2], b[2], f), way: Math.sign(b[0] - a[0]) * (trip < 0.5 ? 1 : -1), power: ease(1.2, 3, up) * (1 - dawn) * (0.35 + (1 - dusk) * 0.65) };
            });
            render?.({
                box: [x, y, wide, tall],
                weights: { dusk: dusk * day, dawn, fill: fill * day, lamps: lamps * lit * power, beacon: red * mix(1, pulse * 1.3, ease(0.4, 1.6, red)) * ease(0.8, 1.2, up) },
                lean: phone ? [0, 0] : [lean.x * 16, lean.y * 7],
                rovers,
            });
            door.style.transform = `translate(${x + wide * 0.677}px, ${y + tall * 0.7}px)`;
            door.style.width = `${wide * 0.105}px`;
            door.style.height = `${tall * 0.15}px`;
            stars.forEach((layer, index) => {
                layer.style.transform = `translate3d(${lean.x * -(2 + index * 3)}px, ${-s * h * (0.02 + index * 0.02)}px, 0)`;
                layer.style.opacity = String((0.3 + index * 0.16) * (1 - (dusk * 0.35 + dawn * 0.7)));
            });
            if (still) return;
            const at = Math.max(0, Math.min(beats.length - 0.001, (s - START) / BEAT));
            const beat = Math.floor(at);
            const t = s < START ? 0 : Math.min(1, Math.round((at - beat) * 1.35 * 25) / 25);
            setScene((old) => (old.beat === beat && old.t === t ? old : { beat, t }));
        }
        function size() {
            const phone = view.clientWidth < 800;
            const [wide, tall] = phone ? [372, 500] : [1000, 452];
            const room = view.clientHeight - frame.offsetTop - frame.parentElement!.offsetTop - 84;
            const scale = Math.min(frame.clientWidth / wide, phone ? room / tall : Infinity);
            fit.style.width = `${wide}px`;
            fit.style.height = `${tall}px`;
            fit.style.transform = `scale(${scale})`;
            fit.style.left = phone ? `${(frame.clientWidth - wide * scale) / 2}px` : '0';
            frame.style.height = `${tall * scale}px`;
        }
        const loop = (now: number) => { draw(now); raf = requestAnimationFrame(loop); };
        const move = (event: PointerEvent) => {
            lean.tx = event.clientX / innerWidth - 0.5;
            lean.ty = event.clientY / innerHeight - 0.5;
        };
        size();
        const resize = new ResizeObserver(() => { size(); if (still) draw(0); });
        resize.observe(view);
        const seen = new IntersectionObserver(async ([entry]) => {
            cancelAnimationFrame(raf);
            visible = entry.isIntersecting;
            if (!visible) return;
            // One canvas has one WebGL context, so load it once however often this effect restarts.
            light.current ??= createLight(el.querySelector('canvas')!, surface.passes, surface.mask, surface.depth, innerWidth < 800).catch(() => null);
            render = await light.current;
            el.classList.toggle('is-flat', !render);
            cancelAnimationFrame(raf);
            if (!visible) return;
            before = performance.now();
            if (still) draw(before); else raf = requestAnimationFrame(loop);
        }, { rootMargin: '60%' });
        seen.observe(el);
        redraw.current = () => { if (still) draw(0); };
        if (!still) addEventListener('pointermove', move, { passive: true });
        return () => {
            visible = false;
            cancelAnimationFrame(raf);
            resize.disconnect();
            seen.disconnect();
            removeEventListener('pointermove', move);
        };
    }, [still]);
    useEffect(() => redraw.current(), [out]);

    // The pointer walks to whichever control the story uses next.
    useEffect(() => {
        const app = root.current!.querySelector<HTMLElement>('.op-window .nx-app')!;
        const cursor = app.querySelector<SVGElement>('.nx-cursor')!;
        const name = scene.beat === 0 ? 'run' : scene.beat === 2 ? 'allow' : '';
        const target = name && app.querySelector<HTMLElement>(`[data-cursor="${name}"]`);
        cursor.style.opacity = target && scene.t > 0.2 && scene.t < 0.95 ? '1' : '0';
        if (!target) return;
        const outer = app.getBoundingClientRect();
        const box = target.getBoundingClientRect();
        const scale = outer.width / app.offsetWidth;
        const near = scene.t >= 0.44;
        const x = (box.left - outer.left) / scale + (name === 'run' ? box.width / scale / 2 : 88);
        const y = (box.top - outer.top) / scale + box.height / scale / 2;
        cursor.style.transform = `translate(${near ? x : x - 130}px, ${near ? y : y + 120}px) scale(${scene.t >= 0.64 && scene.t < 0.74 ? 0.84 : 1})`;
    }, [scene]);

    const jump = (index: number) => scrollTo({ top: root.current!.offsetTop + (START + BEAT * (index + 0.6)) * innerHeight, behavior: 'smooth' });

    return (
        <section ref={root} id="shift" className={`op-stage ${still ? 'is-still' : ''}`} style={still ? undefined : { height: `${(LENGTH + 1) * 100}svh` }}>
            <div className={`op-view ${scene.beat === 2 && scene.t > 0 && scene.t < 0.72 ? 'is-asking' : ''}`}>
                <div className="op-stars" /><div className="op-stars is-near" />
                <img className="op-flat" src={picture('still-night')} alt="" loading="lazy" />
                <canvas aria-hidden="true" />
                <div className="op-shade" />
                <button type="button" className="op-door" aria-pressed={!out} aria-label={out ? 'Turn the station light on' : 'Turn the station light off'} onClick={() => setOut(!out)} />
                <div className="op-tale">
                    <div className="op-lines">
                        {beats.map(({ tab, title, body }, index) => <div key={tab} data-on={scene.beat === index}><h2>{title}</h2><p>{body}</p></div>)}
                    </div>
                    <div className="op-window"><div className="op-fit"><AppScene beat={beats[scene.beat].scene} t={scene.t} /></div></div>
                </div>
                <div className="op-tabs">
                    {beats.map(({ tab }, index) => <button key={tab} type="button" aria-current={scene.beat === index ? 'step' : undefined} onClick={() => jump(index)}><i style={{ transform: `scaleX(${index < scene.beat ? 1 : index > scene.beat ? 0 : scene.t})` }} />{tab}</button>)}
                </div>
            </div>
            {still && beats.map(({ tab, title, body, scene: step }) => (
                <div key={tab} className="op-still-beat"><h2>{title}</h2><p>{body}</p><div className="op-still-app"><AppScene beat={step} t={1} /></div></div>
            ))}
        </section>
    );
}
