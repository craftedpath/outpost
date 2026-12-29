// Relights a still scene. scene.py renders the station once per light source, and this
// adds those renders back together, so the page can set the sun and switch on a room.
// The film look goes on last, so grain touches the picture and never the text on top of it.

export type Rect = [x: number, y: number, w: number, h: number];
export type Pass = { src: string; rect?: Rect };
/** A headlight far out on the plain. `x` and `y` are on the image, `z` is meters from the camera. */
export type Rover = { x: number; y: number; z: number; way: number; power: number };
export type View = {
    /** Where the image sits, in CSS pixels from the canvas's top left. */
    box: Rect;
    weights: Record<string, number>;
    lean?: [number, number];
    rovers?: Rover[];
};

const ROVERS = 6;
const SUN = ['day', 'dusk', 'dawn', 'fill'];
/** 35mm. `size` is the grain in CSS pixels. */
const film = { grain: 0.12, size: 0.9, contrast: 1.15, glow: 0.35, vignette: 0.22 };
const calm = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const vertex = `#version 300 es
in vec2 corner; out vec2 at; uniform vec4 box;
void main() { at = (corner * .5 + .5 - box.xy) / box.zw; gl_Position = vec4(corner.x, -corner.y, 0., 1.); }`;

const fragment = (names: string[], depth: boolean) => `#version 300 es
precision highp float;
in vec2 at; out vec4 color;
uniform sampler2D mask${names.map((name) => `, t_${name}`).join('')}${depth ? ', depth' : ''};
uniform vec4 ${names.map((name) => `r_${name}`).join(', ')};
uniform float ${names.map((name) => `w_${name}`).join(', ')};
uniform vec2 lean; uniform float shape;
uniform vec4 rover[${ROVERS}]; uniform float way[${ROVERS}];
uniform vec2 screen; uniform float unit, seed, grain, grainSize, contrast, glow, vignette;
float noise(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))) - .5; }
float hash(ivec2 p, uint s) {
    uvec3 v = uvec3(p, s) * 1664525u + 1013904223u;
    v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z;
    return float(v.x >> 8u) / 16777215.;
}
float clump(vec2 p, uint s) {
    ivec2 i = ivec2(floor(p)); vec2 f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(hash(i, s), hash(i + ivec2(1, 0), s), f.x), mix(hash(i + ivec2(0, 1), s), hash(i + 1, s), f.x), f.y) - .5;
}
// Two sizes of clump, turned against each other so no pixel grid shows.
float film(vec2 p) {
    uint s = uint(seed);
    return clump(p, s) * 1.25 + clump(mat2(.8, .6, -.6, .8) * p * .53, s + 77u) * .85;
}
vec3 far(sampler2D map, vec4 r, vec2 uv, float w, float wide) {
    vec2 p = (uv - r.xy) / r.zw;
    vec2 q = min(p, 1. - p);
    float lod = log2(max(1., wide * float(textureSize(map, 0).x) / r.z));
    return textureLod(map, clamp(p, 0., 1.), lod).rgb * w * smoothstep(-.02, .04, min(q.x, q.y));
}
vec3 pass(sampler2D map, vec4 r, vec2 uv, float w) {
    vec2 p = (uv - r.xy) / r.zw;
    vec2 q = min(p, 1. - p);
    float inside = r.z < 1. ? smoothstep(0., .03, min(q.x, q.y)) : 1.;
    return texture(map, p).rgb * w * inside;
}
void main() {
    vec2 uv = at;
    ${depth ? 'uv += lean * texture(depth, uv).r; uv = at + lean * texture(depth, uv).r;' : ''}
    // Returning early here would break mipmap selection along the edge and draw a hairline.
    float frame = step(0., uv.y) * step(uv.y, 1.) * step(0., uv.x) * step(uv.x, 1.);
    float solid = texture(mask, uv).r;
    vec3 light = vec3(0.);
    ${names.map((name) => `if (w_${name} > .0005) light += pass(t_${name}, r_${name}, uv, w_${name});`).join('\n    ')}
    float spill = 0.;
    ${depth ? `vec3 ground = texture(t_fill, uv).rgb;
    float here = texture(depth, uv).r;
    for (int i = 0; i < ${ROVERS}; i++) {
        vec4 r = rover[i];
        if (r.w <= 0.) continue;
        float near = 1. - .98 * (log(r.z) - log(18.)) / (log(1800.) - log(18.));
        float open = smoothstep(-.012, .004, near - texture(depth, r.xy).r);
        float size = .012 * 34. / r.z;
        vec2 d = (uv - r.xy) * vec2(shape, 1.);
        spill += (exp(-dot(d, d) / (size * size * .035)) * 2.4 + exp(-length(d) / (size * .55)) * .16) * open * r.w;
        // The pool of light on the ground ahead of it.
        vec2 g = d - vec2(way[i] * size * 2.6, size * .42);
        float pool = exp(-g.x * g.x / (size * size * 5.5) - g.y * g.y / (size * size * .3)) * smoothstep(-size * 1.2, size * 1.5, d.x * way[i]);
        light += ground * pool * 9. * r.w * smoothstep(.1, .02, abs(here - near));
    }` : ''}
    float rim = smoothstep(1., .95, uv.y);
    light *= rim;
    light *= frame;
    spill *= frame;
    solid *= frame;
    if (glow > .001) {
        vec3 halo = vec3(0.);
        float turn = hash(ivec2(gl_FragCoord.xy), uint(seed) + 9u) * 6.2832;
        for (int i = 0; i < 7; i++) {
            float away = .006 + .0075 * float(i);
            vec2 to = uv + vec2(cos(turn), sin(turn) * shape) * away;
            turn += 2.4;
            ${names.filter((name) => !SUN.includes(name)).map((name) => `if (w_${name} > .0005) halo += far(t_${name}, r_${name}, to, w_${name}, away * .9);`).join('\n            ')}
        }
        light += halo / 7. * glow * .5 * rim;
    }
    light = 1. - exp(-(light + spill) * 1.35);
    vec3 shown = mix(light * 12.92, 1.055 * pow(max(light, vec3(1e-5)), vec3(1. / 2.4)) - .055, step(.0031308, light));
    // The film look, in the same tones the eye sees.
    vec2 spot = gl_FragCoord.xy / unit;
    // An S-curve around a dark gray. It keeps detail in the dome and in the ground.
    shown = clamp(shown, 1e-4, .9999);
    vec3 rise = pow(shown, vec3(contrast));
    shown = rise / (rise + pow(1. - shown, vec3(contrast)) * pow(.55, contrast - 1.));
    vec2 middle = gl_FragCoord.xy / screen - .5;
    shown *= 1. - vignette * smoothstep(.12, .62, dot(middle, middle) * 1.5);
    shown = max(shown, 0.);
    float tone = clamp(dot(shown, vec3(.2126, .7152, .0722)), 0., 1.);
    // Grain is strongest in the middle grays, and faint in the sky.
    float body = mix(.14, 1., smoothstep(.0, .42, tone)) * mix(1., .4, smoothstep(.6, 1., tone));
    shown += film(spot / grainSize) * grain * body * mix(.55, 1., solid);
    shown += noise(gl_FragCoord.xy) / 160. * solid;
    color = vec4(max(shown, 0.), max(solid, clamp(spill, 0., 1.)));
}`;

export async function createLight(canvas: HTMLCanvasElement, passes: Record<string, Pass>, maskSrc: string, depthSrc?: string, small = false) {
    const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
    if (!gl) return null;
    const names = Object.keys(passes);
    const program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment(names, Boolean(depthSrc))]] as const) {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader');
        gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, 'corner');
    gl.enableVertexAttribArray(corner);
    gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    const spots = new Map<string, WebGLUniformLocation | null>();
    const at = (name: string) => {
        if (!spots.has(name)) spots.set(name, gl.getUniformLocation(program, name));
        return spots.get(name)!;
    };

    const sources: [string, string, boolean][] = [...names.map((name): [string, string, boolean] => [`t_${name}`, passes[name].src, true]), ['mask', maskSrc, false]];
    if (depthSrc) sources.push(['depth', depthSrc, false]);
    await Promise.all(sources.map(async ([name, src, tone], unit) => {
        const blob = await (await fetch(src)).blob();
        const image = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
        const scale = small ? 0.5 : 1;
        const bitmap = small ? await createImageBitmap(image, { resizeWidth: Math.round(image.width * scale), resizeHeight: Math.round(image.height * scale), resizeQuality: 'high' }) : image;
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
        // The GPU turns sRGB back into light before mixing.
        gl.texImage2D(gl.TEXTURE_2D, 0, tone ? gl.SRGB8_ALPHA8 : gl.R8, tone ? gl.RGBA : gl.RED, gl.UNSIGNED_BYTE, bitmap);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.uniform1i(at(name), unit);
        image.close();
        bitmap.close();
    }));
    for (const name of names) gl.uniform4f(at(`r_${name}`), ...(passes[name].rect ?? [0, 0, 1, 1]));

    return ({ box: [x, y, w, h], weights, lean = [0, 0], rovers = [] }: View) => {
        const ratio = Math.min(devicePixelRatio, 2);
        const [cw, ch] = [canvas.clientWidth, canvas.clientHeight];
        const [pw, ph] = [Math.round(cw * ratio), Math.round(ch * ratio)];
        if (canvas.width !== pw || canvas.height !== ph) [canvas.width, canvas.height] = [pw, ph];
        gl.viewport(0, 0, pw, ph);
        gl.uniform4f(at('box'), x / cw, y / ch, w / cw, h / ch);
        gl.uniform2f(at('lean'), lean[0] / w, lean[1] / h);
        gl.uniform1f(at('shape'), w / h);
        gl.uniform2f(at('screen'), pw, ph);
        gl.uniform1f(at('unit'), ratio);
        // New grain twelve times a second. It holds still for reduced motion.
        gl.uniform1f(at('seed'), calm ? 1 : Math.floor(performance.now() / 83) % 4096);
        for (const [name, value] of [['grain', film.grain], ['grainSize', film.size], ['contrast', film.contrast], ['glow', film.glow], ['vignette', film.vignette]] as const) gl.uniform1f(at(name), value);
        for (const name of names) gl.uniform1f(at(`w_${name}`), weights[name] ?? 0);
        if (depthSrc) {
            const slots = Array.from({ length: ROVERS }, (_, index) => rovers[index]);
            gl.uniform4fv(at('rover[0]'), slots.flatMap((r) => (r ? [r.x, r.y, r.z, r.power] : [0, 0, 1, 0])));
            gl.uniform1fv(at('way[0]'), slots.map((r) => r?.way ?? 0));
        }
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
}
