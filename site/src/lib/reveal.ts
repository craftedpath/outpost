// Each [data-reveal] block below the fold waits, then plays once when it
// scrolls into view. Without this script everything is simply visible.
const blocks = document.querySelectorAll<HTMLElement>('[data-reveal]');

if (matchMedia('(prefers-reduced-motion: no-preference)').matches) {
    const seen = new IntersectionObserver(
        (entries) => {
            for (const { target, isIntersecting } of entries) {
                if (!isIntersecting) continue;
                target.classList.replace('is-waiting', 'is-in');
                seen.unobserve(target);
            }
        },
        { rootMargin: '0px 0px -18% 0px' },
    );
    for (const block of blocks) {
        if (block.getBoundingClientRect().top < innerHeight) continue;
        block.classList.add('is-waiting');
        seen.observe(block);
    }
}

export {};
