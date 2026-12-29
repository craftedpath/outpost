// The hero: the station cut open. The rooms come on one at a time, and hovering
// one dims the others. CSS places .op-base and the labels, so both work before this runs.
import { ease } from '../ease';
import { createLight, type Rect } from './light';
import { cutaway, tour } from './scenes';

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

export function runRooms(root: HTMLElement) {
    const canvas = root.querySelector('canvas')!;
    const base = root.querySelector<HTMLElement>('.op-base')!;
    const labels = Array.from(root.querySelectorAll<HTMLElement>('[data-room]'));
    const levels = tour.map(() => 0);
    let hovered = -1;
    let before = 0;
    let clock = 0;
    let raf = 0;
    let visible = false;
    let loading: ReturnType<typeof createLight> | undefined;
    let render: Awaited<ReturnType<typeof createLight>> = null;

    labels.forEach((label, index) => {
        // Names wait for their rooms. Without this script they simply show.
        label.style.opacity = '0';
        label.addEventListener('pointerenter', () => { hovered = index; if (calm) draw(0); });
        label.addEventListener('pointerleave', () => { hovered = -1; if (calm) draw(0); });
    });

    function draw(now: number) {
        const step = Math.min(0.05, (now - before) / 1000);
        before = now;
        clock += step;
        levels.forEach((level, index) => {
            const goal = clock > 0.7 + index * 0.32 || calm ? (hovered < 0 ? 0.85 : hovered === index ? 1.15 : 0.3) : 0;
            levels[index] = calm ? goal : level + (goal - level) * (1 - Math.exp(-step * 6));
            labels[index].style.opacity = String(ease(0.1, 0.7, levels[index]));
        });
        const start = calm ? 1 : ease(0, 1.4, clock);
        const box: Rect = [base.offsetLeft, base.offsetTop, base.offsetWidth, base.offsetHeight];
        render?.({
            box,
            weights: {
                day: 0.5 * start, fill: 0.05, lamps: start, beacon: 0.4 + 0.3 * Math.cos(clock * 2.4),
                ...Object.fromEntries(tour.map((room, index) => [room.id, levels[index]])),
            },
        });
    }
    const loop = (now: number) => { draw(now); raf = requestAnimationFrame(loop); };
    new IntersectionObserver(async ([entry]) => {
        cancelAnimationFrame(raf);
        visible = entry.isIntersecting;
        if (!visible) return;
        loading ??= createLight(canvas, cutaway.passes, cutaway.mask, undefined, innerWidth < 800).catch(() => null);
        render = await loading;
        // Without WebGL 2 the page keeps its still picture.
        if (!render) {
            root.classList.add('is-flat');
            for (const label of labels) label.style.opacity = '';
            return;
        }
        // It may have scrolled away while the pictures loaded.
        cancelAnimationFrame(raf);
        if (!visible) return;
        before = performance.now();
        if (calm) draw(before); else raf = requestAnimationFrame(loop);
    }).observe(root);
    if (calm) addEventListener('resize', () => draw(0), { passive: true });
}
