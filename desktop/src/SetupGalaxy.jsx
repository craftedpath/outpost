import { memo, useEffect, useRef } from "react";

const starLayerShift = [0.06, 0.16, 0.3];
const starLayerSpin = [0.016, 0.034, 0.058];
const hueLayerShift = 0.04;
const hueLayerSpin = 0.01;
const layerShifts = [hueLayerShift, ...starLayerShift];
const layerSpins = [hueLayerSpin, ...starLayerSpin];

function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createStars() {
  const next = mulberry32(0x0b17);
  return Array.from({ length: 760 }, () => {
    const pulseRoll = next();
    const depthRoll = next();
    const depth = depthRoll > 0.82 ? 2 : depthRoll > 0.48 ? 1 : 0;
    return {
      x: next() * 1600,
      y: next() * 900,
      r: depth === 2 ? 0.55 + next() * 1.15 : 0.18 + next() * (0.55 + depth * 0.25),
      opacity: 0.12 + next() * 0.5,
      pulse: pulseRoll > 0.78,
      depth,
      duration: `${2.6 + next() * 5.4}s`,
      delay: `${next() * -8}s`,
    };
  });
}

const stars = createStars();
const starLayers = [0, 1, 2].map((depth) => stars.filter((star) => star.depth === depth));

export function galaxyLayerTransform(offset, shift, spin) {
  const turn = offset * spin;
  const sweep = offset / 240;
  const radius = 10 + offset * (0.035 + shift * 0.12);
  return `translate3d(${Math.sin(sweep) * radius}px, ${offset * shift + Math.cos(sweep) * radius * 0.28}px, 0) rotate(${turn}deg)`;
}

function GalaxyLayer({ layerRef, children }) {
  return (
    <div ref={layerRef} className="outpost-setup-galaxy__layer">
      <svg viewBox="0 0 1600 900" preserveAspectRatio="xMidYMid slice" className="outpost-setup-galaxy__svg">
        {children}
      </svg>
    </div>
  );
}

/** `depth` (0 to 1) eases the camera further into the stars as setup moves along. */
export const SetupGalaxy = memo(function SetupGalaxy({ depth = 0, animate = true }) {
  const layersRef = useRef([]);

  useEffect(() => {
    if (!animate) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;
    const started = performance.now();
    const tick = (now) => {
      const offset = Math.sin((now - started) / 9000) * 72;
      layersRef.current.forEach((layer, index) => {
        if (!layer) return;
        layer.style.transform = galaxyLayerTransform(offset, layerShifts[index], layerSpins[index]);
      });
      frame = requestAnimationFrame(tick);
    };
    function syncMotion() {
      cancelAnimationFrame(frame);
      if (!reduced.matches) frame = requestAnimationFrame(tick);
    }
    syncMotion();
    reduced.addEventListener("change", syncMotion);
    return () => {
      reduced.removeEventListener("change", syncMotion);
      cancelAnimationFrame(frame);
    };
  }, [animate]);

  const bindLayer = (index) => (node) => {
    layersRef.current[index] = node;
  };

  return (
    <div className="outpost-setup-galaxy" data-animate={animate} aria-hidden="true" style={{ "--outpost-galaxy-depth": depth }}>
      <div className="outpost-setup-galaxy__frame">
        {/* Soft light, drawn with CSS gradients. SVG blur filters on layers this size render as
            hard-edged discs in WebKit, so nothing here uses a filter. */}
        <div ref={bindLayer(0)} className="outpost-setup-galaxy__layer outpost-setup-galaxy__light" />
        {starLayers.map((layer, depth) => (
          <GalaxyLayer key={`stars-${depth}`} layerRef={bindLayer(depth + 1)}>
            {layer.map((star, index) => (
              <circle
                key={`star-${depth}-${index}`}
                className={star.pulse ? "outpost-setup-galaxy__star is-pulse" : "outpost-setup-galaxy__star"}
                cx={star.x}
                cy={star.y}
                r={star.r}
                fill="var(--ink)"
                fillOpacity={star.opacity}
                style={{
                  "--outpost-star-twinkle-duration": star.duration,
                  "--outpost-star-twinkle-delay": star.delay,
                }}
              />
            ))}
          </GalaxyLayer>
        ))}
      </div>
      <div className="outpost-setup-galaxy__veil" />
    </div>
  );
});
