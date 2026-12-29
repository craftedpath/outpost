import { Children, cloneElement, createContext, forwardRef, useContext, useLayoutEffect, useRef, useState } from "react";
import { matrixDotDelay, matrixDotIsGap } from "./motionMatrix";
import { scheduleMotionExit } from "./motionTiming";

const MotionContext = createContext(true);

export function useMotionOpen() {
  return useContext(MotionContext);
}

export function MotionPresence({ children, exitToken = "--dropdown-close-dur" }) {
  const parentOpen = useMotionOpen();
  const open = Boolean(children);
  const [retained, setRetained] = useState(children);

  useLayoutEffect(() => {
    if (open) {
      setRetained(children);
      return undefined;
    }
    if (!retained) return undefined;
    return scheduleMotionExit(() => setRetained(null), exitToken);
  }, [children, open, retained, exitToken]);

  const content = open ? children : retained;
  if (!content) return null;
  return <MotionContext.Provider value={open && parentOpen}>{content}</MotionContext.Provider>;
}

export const MotionSurface = forwardRef(function MotionSurface({ as: Component = "div", variant = "dropdown", className = "", children, ...props }, ref) {
  const open = useMotionOpen();
  const motionClass = variant === "panel" ? "t-panel-slide" : `t-${variant}`;
  return <Component {...props} ref={ref} className={`${className} ${motionClass} ${open ? "is-open" : "is-closing"}`.trim()} data-open={String(open)} inert={!open || undefined} aria-hidden={!open || undefined}>{children}</Component>;
});

export function MotionBackdrop({ className = "", children, ...props }) {
  const open = useMotionOpen();
  return <div {...props} className={`${className} motion-backdrop ${open ? "is-open" : "is-closing"}`} inert={!open || undefined} aria-hidden={!open || undefined}>{children}</div>;
}

function positionTabPill(pill, tab, animate) {
  if (!tab) return;
  pill.style.transition = animate ? "" : "none";
  pill.style.transform = `translate(${tab.offsetLeft}px, ${tab.offsetTop}px)`;
  pill.style.width = `${tab.offsetWidth}px`;
  pill.style.height = `${tab.offsetHeight}px`;
  if (!animate) {
    void pill.offsetWidth;
    pill.style.transition = "";
  }
}

export function MotionTabs({ className = "", children, ...props }) {
  const rootRef = useRef(null);
  const pillRef = useRef(null);
  const previousTabRef = useRef(null);

  useLayoutEffect(() => {
    const active = rootRef.current.querySelector('[aria-selected="true"]');
    if (previousTabRef.current !== active) {
      positionTabPill(pillRef.current, active, Boolean(previousTabRef.current));
    }
    previousTabRef.current = active;
  }, [children]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const observer = new ResizeObserver(() => {
      positionTabPill(pillRef.current, root.querySelector('[aria-selected="true"]'), false);
    });
    observer.observe(root);
    for (const tab of root.querySelectorAll('[role="tab"]')) observer.observe(tab);
    return () => observer.disconnect();
  }, []);

  return <div {...props} ref={rootRef} className={`${className} t-tabs outpost-motion-tabs`}><span ref={pillRef} className="t-tabs-pill" aria-hidden="true" />{Children.map(children, (child) => child?.props?.role === "tab" ? cloneElement(child, { className: `${child.props.className || ""} t-tab` }) : child)}</div>;
}

export function MotionToggle({ className = "", onClick, ...props }) {
  const [interacted, setInteracted] = useState(false);
  const on = className.split(/\s+/).includes("is-on");
  return <button type="button" role="switch" {...props} aria-pressed={undefined} aria-checked={on} data-on={String(on)} className={`${className} t-toggle${interacted ? " is-init" : ""}`} onClick={(event) => { setInteracted(true); onClick?.(event); }}><span className="t-toggle-thumb" /></button>;
}

const MATRIX_DOTS = Array.from({ length: 16 }, (_, index) => index);

export function MotionMatrix({ variant = "orbit", rounded = false, className = "", ...props }) {
  return (
    <div {...props} className={["t-matrix", className].filter(Boolean).join(" ")} data-variant={variant}>
      {MATRIX_DOTS.map((index) => {
        if (matrixDotIsGap(index, rounded)) return <i key={index} className="is-gap" />;
        const delay = matrixDotDelay(index, variant);
        if (delay == null) return <i key={index} className="is-steady" />;
        return <i key={index} style={{ "--d": delay }} />;
      })}
    </div>
  );
}
