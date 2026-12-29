// The last scene: the name comes up behind the hills with the sun.
import { ease, mix } from '../ease';
import { createLight } from './light';
import { surface } from './scenes';

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

export function runDawn(section: HTMLElement) {
    const view = section.querySelector<HTMLElement>('.op-view')!;
    const word = section.querySelector<HTMLElement>('.op-word')!;
    const copy = section.querySelector<HTMLElement>('.op-dawn-copy')!;
    let loading: ReturnType<typeof createLight> | undefined;
    let render: Awaited<ReturnType<typeof createLight>> = null;
    let raf = 0;
    let visible = false;

    function draw() {
        const [w, h] = [view.clientWidth, view.clientHeight];
        const phone = w < 800;
        const s = calm ? 1 : Math.max(0, Math.min(1, -section.getBoundingClientRect().top / (section.offsetHeight - h)));
        const wide = phone ? Math.max(w * 2.1, h * 0.85) : Math.max(w, h * surface.shape) * mix(1.1, 1.02, s);
        const tall = wide / surface.shape;
        const up = ease(0.05, 0.8, s);
        render?.({
            box: [phone ? w / 2 - wide * 0.685 : (w - wide) / 2, h - tall * mix(0.94, 0.985, s), wide, tall],
            weights: { dawn: ease(0.1, 0.85, s) * 1.9, fill: 0.1, lamps: mix(1, 0.22, up), beacon: mix(0.5, 0.1, up) },
        });
        word.style.transform = `translate3d(-50%, ${mix(58, 0, up)}%, 0)`;
        word.style.opacity = String(mix(0.12, 1, ease(0, 0.6, s)));
        copy.style.opacity = String(ease(0.4, 0.75, s));
        copy.style.pointerEvents = s > 0.4 ? '' : 'none';
    }
    const loop = () => { draw(); raf = requestAnimationFrame(loop); };
    new IntersectionObserver(async ([entry]) => {
        cancelAnimationFrame(raf);
        visible = entry.isIntersecting;
        if (!visible) return;
        loading ??= createLight(section.querySelector('canvas')!, surface.passes, surface.mask, undefined, innerWidth < 800).catch(() => null);
        render = await loading;
        if (!render) { section.classList.add('is-flat'); return; }
        // It may have scrolled away while the pictures loaded.
        cancelAnimationFrame(raf);
        if (!visible) return;
        if (calm) draw(); else raf = requestAnimationFrame(loop);
    }, { rootMargin: '60%' }).observe(section);
    if (calm) addEventListener('resize', draw, { passive: true });
}
