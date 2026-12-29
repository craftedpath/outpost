import type { Pass, Rect } from './light';
import rooms from './renders/rooms.json';

const files = import.meta.glob<string>('./renders/*.webp', { eager: true, query: '?url', import: 'default' });
const file = (name: string) => files[`./renders/${name}.webp`];
const load = (view: string, names: string[]): Record<string, Pass> => Object.fromEntries(names.map((name) => [name, { src: file(`${view}-${name}`) }]));

export const surface = { passes: load('surface', ['dusk', 'dawn', 'fill', 'lamps', 'beacon']), mask: file('surface-mask'), depth: file('surface-depth'), shape: 1.6 };

export type RoomId = keyof typeof rooms;
export const cutaway = {
    passes: {
        ...load('cutaway', ['day', 'fill', 'lamps', 'beacon']),
        ...Object.fromEntries((Object.keys(rooms) as RoomId[]).map((id) => [id, { src: file(`cutaway-${id}`), rect: rooms[id] as unknown as Rect }])),
    },
    mask: file('cutaway-mask'),
    shape: 0.98,
};

/** Rooms in the order they light up. `at` is the room on the image, without the crop's margin. */
export const tour: { id: RoomId; name: string; title: string; at: Rect }[] = [
    { id: 'projects', name: 'Projects', title: 'A shelf for every Project.' },
    { id: 'today', name: 'Today', title: 'One wall for what’s due.' },
    { id: 'models', name: 'Models', title: 'Dock any model.' },
    { id: 'code', name: 'Code', title: 'Work in the real codebase.' },
    { id: 'memory', name: 'Memory', title: 'Say it once.' },
].map((room) => {
    const [x, y, w, h] = rooms[room.id as RoomId];
    const [mx, my] = [2 / 54.72, 2 / (54.72 / 0.98)];
    return { ...room, id: room.id as RoomId, at: [x + mx, y + my, w - mx * 2, h - my * 2] };
});

export const still = (name: string) => file(name);
