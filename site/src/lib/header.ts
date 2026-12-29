// The header is clear at the top of the page. It leaves on the way down and
// comes back, with a backing, on the way up.
const header = document.querySelector<HTMLElement>('.op-header')!;
let last = scrollY;

const settle = () => {
    const y = scrollY;
    if (Math.abs(y - last) < 6 && y > 36) return;
    header.classList.toggle('is-solid', y > 36);
    header.classList.toggle('is-away', y > 120 && y > last);
    last = y;
};
addEventListener('scroll', settle, { passive: true });
settle();

export {};
