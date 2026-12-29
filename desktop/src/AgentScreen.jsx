import { useCallback, useEffect, useRef, useState } from "react";
import { AgentCursor } from "./AgentCursor.jsx";
import { subscribeWebAgentBrowser, subscribeWebAgentPointer } from "./webAgentBrowser.js";

/**
 * Live screencast of a headless agent tab in the web build. The stage is the
 * page's own viewport size, scaled to fit the pane, so the agent cursor uses
 * page coordinates unchanged. `engaged` keeps the cursor resting in place
 * while a run is still using the tab. `runClass` and `label` give the cursor its run's color and name.
 */
export function AgentScreen({ tabId, engaged, runClass, label, onPageChange }) {
  const [frame, setFrame] = useState(null);
  const [scale, setScale] = useState(1);
  const hostRef = useRef(null);
  const onPageChangeRef = useRef(onPageChange);
  onPageChangeRef.current = onPageChange;
  useEffect(() => subscribeWebAgentBrowser((message) => {
    if (message.type !== "frame" || message.tabId !== tabId) return;
    setFrame(message);
    onPageChangeRef.current?.(message.url);
  }), [tabId]);
  const width = frame?.width || 1280;
  const height = frame?.height || 800;
  useEffect(() => {
    const node = hostRef.current;
    if (!node) return undefined;
    const measure = () => setScale(Math.min(1, node.clientWidth / width, node.clientHeight / height) || 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [width, height]);
  const subscribe = useCallback((callback) => subscribeWebAgentPointer(tabId, callback), [tabId]);
  return (
    <div ref={hostRef} className="agent-screen" role="img" aria-label={frame?.title ? `Agent browser: ${frame.title}` : "Agent browser"}>
      <div className="agent-screen__stage" style={{ width, height, transform: `scale(${scale})` }}>
        {frame
          ? <img className="agent-screen__frame" src={`data:image/jpeg;base64,${frame.data}`} alt="" width={width} height={height} draggable={false} />
          : <div className="agent-screen__loading" />}
        <AgentCursor subscribe={subscribe} engaged={engaged} runClass={runClass} label={label} />
      </div>
    </div>
  );
}
