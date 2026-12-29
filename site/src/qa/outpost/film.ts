// The launch film. One night at the station, drawn with the homepage's light passes.
import { ease, mix } from '@/components/home/ease';
import { createLight, type Rect, type Rover } from '@/components/home/station/light';
import routes from '@/components/home/station/renders/routes.json';
import { surface } from '@/components/home/station/scenes';

const LONG = 18;
const lines: [number, number, string][] = [[2.6, 5.2, 'You go to bed.'], [6, 8.8, 'Your agents don’t.'], [9.6, 12.2, 'They knock before they ship.'], [13, 15.2, 'Good morning.']];

export function runFilm(root: HTMLElement) {
    const caption = root.querySelector('p')!;
    const end = root.querySelector<HTMLElement>('.bd-film-end')!;
    const button = root.querySelector('button')!;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let render: Awaited<ReturnType<typeof createLight>> = null;
    let clock = calm ? 10.8 : 0;
    let before = 0;
    let raf = 0;
    let playing = !calm;
    let visible = false;

    function draw(now: number) {
        clock = (clock + (playing ? Math.max(0, Math.min(0.05, (now - before) / 1000)) : 0)) % LONG;
        before = now;
        const t = clock;
        const [w, h] = [root.clientWidth, root.clientHeight];
        // Starts at the door and backs away until the whole station is in frame.
        const back = ease(1.2, 9, t);
        const wide = Math.max(w, h * surface.shape) * Math.exp(mix(Math.log(3.6), Math.log(1.03), back));
        const tall = wide / surface.shape;
        const x = Math.min(0, Math.max(w - wide, w * mix(0.5, 0.66, back) - wide * 0.685 * 1.06));
        const y = Math.min(0, Math.max(h - tall, h * mix(0.52, 0.8, back) - tall * 0.775));
        const flick = t < 0.7 ? 0 : t < 1.15 ? 0.5 + 0.5 * Math.sign(Math.sin(t * 58)) : 1;
        const asks = ease(8.8, 9.4, t) * (1 - ease(12, 12.6, t));
        const dawn = ease(12.2, 14.6, t);
        const out = 1 - ease(15.1, 15.9, t);
        const rovers: Rover[] = routes.map((route, index) => {
            const along = Math.min(0.98, (t * 0.045 + index * 0.2) % 1) * (route.length - 1.001);
            const i = Math.floor(along);
            const [a, b] = [route[i], route[i + 1]];
            return { x: mix(a[0], b[0], along - i), y: mix(a[1], b[1], along - i), z: mix(a[2], b[2], along - i), way: Math.sign(b[0] - a[0]), power: ease(4, 5.5, t) * (1 - dawn) * out };
        });
        render?.({
            box: [x, y, wide, tall] as Rect,
            weights: { dawn: dawn * 1.6 * out, fill: 0.12 * ease(1, 3, t) * out, lamps: flick * mix(1.1, 0.25, dawn) * out, beacon: (0.08 + asks * (1.2 + 0.9 * Math.cos((t - 9.4) * 4))) * ease(1, 2, t) * out },
            rovers,
        });
        const line = lines.find(([from, to]) => t >= from && t < to);
        if (line && caption.textContent !== line[2]) caption.textContent = line[2];
        caption.style.opacity = line ? String(ease(line[0], line[0] + 0.4, t) * (1 - ease(line[1] - 0.35, line[1], t))) : '0';
        end.style.opacity = String(ease(15.7, 16.3, t) * (1 - ease(17.6, 18, t)));
    }
    const loop = (now: number) => { draw(now); raf = requestAnimationFrame(loop); };
    const start = () => {
        cancelAnimationFrame(raf);
        root.dataset.playing = String(playing);
        button.setAttribute('aria-label', playing ? 'Pause the film' : 'Play the film');
        before = performance.now();
        if (visible && playing) raf = requestAnimationFrame(loop); else draw(before);
    };
    button.addEventListener('click', () => { playing = !playing; start(); });
    new ResizeObserver(() => { if (!playing) draw(before); }).observe(root);
    new IntersectionObserver(async ([entry]) => {
        visible = entry.isIntersecting;
        if (visible) render ??= await createLight(root.querySelector('canvas')!, surface.passes, surface.mask, surface.depth, innerWidth < 800);
        start();
    }, { rootMargin: '20%' }).observe(root);
}
