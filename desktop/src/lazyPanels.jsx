import { lazy, Suspense, useState } from "react";

const deferredLoaders = new Set();

/**
 * Panels and screens that are not on the first screen load on first use so
 * the entry chunk every window parses stays small. The terminal, diff, and
 * remote-desktop panels pull in ghostty-web, @pierre/diffs, and noVNC;
 * Settings, Plugins, databases, forms, documents, the code browser, and setup
 * are whole screens.
 * Each wrapper owns its Suspense boundary so a first open never suspends the
 * surrounding workspace.
 */
function lazyPanel(load, name) {
  let Loaded = null;
  const loadOnce = () => load().then((module) => {
    Loaded = module[name];
    return module;
  });
  deferredLoaders.add(loadOnce);
  const Panel = lazy(() => loadOnce().then((module) => ({ default: module[name] })));
  function LazyPanel(props) {
    // React.lazy suspends on its first render even when the chunk is already in memory, which is one
    // blank frame. A panel that mounts after its chunk loaded renders the component itself instead.
    // The choice is made once for each mount, so a panel never switches trees and loses its state.
    const [Direct] = useState(() => Loaded);
    if (Direct) return <Direct {...props} />;
    return <Suspense fallback={null}><Panel {...props} /></Suspense>;
  }
  LazyPanel.displayName = name;
  LazyPanel.preload = () => loadOnce().catch(() => {});
  return LazyPanel;
}

/**
 * Fetches every deferred chunk once the first screen is up, so a later first
 * open renders without a blank frame. Failures are left for the real open to
 * surface.
 */
export function preloadDeferredPanels() {
  for (const load of deferredLoaders) load().catch(() => {});
}

export const CodeChangesPanel = lazyPanel(() => import("./CodeChangesPanel.jsx"), "CodeChangesPanel");
export const CodeTerminalPanel = lazyPanel(() => import("./CodeTerminalPanel.jsx"), "CodeTerminalPanel");

const loadAppSettings = () => import("./AppSettingsModal.jsx");
const loadWorkspaceDatabases = () => import("./WorkspaceDatabases.jsx");
const loadWorkspaceProviderViews = () => import("./WorkspaceProviderViews.jsx");
const loadCanvasLibrary = () => import("./CanvasLibrary.jsx");

export const AppSettingsNav = lazyPanel(loadAppSettings, "AppSettingsNav");
export const AppSettingsPane = lazyPanel(loadAppSettings, "AppSettingsPane");
export const PluginsPage = lazyPanel(() => import("./PluginsModal.jsx"), "PluginsPage");
export const DatabaseWorkspace = lazyPanel(loadWorkspaceDatabases, "DatabaseWorkspace");
export const RecordModal = lazyPanel(loadWorkspaceDatabases, "RecordModal");
export const ProjectWorkspace = lazyPanel(loadWorkspaceProviderViews, "ProjectWorkspace");
export const ProjectsWorkspace = lazyPanel(loadWorkspaceProviderViews, "ProjectsWorkspace");
export const TodayWorkspace = lazyPanel(loadWorkspaceProviderViews, "TodayWorkspace");
export const CanvasInspector = lazyPanel(() => import("./CanvasView.jsx"), "CanvasInspector");
export const CommandPalette = lazyPanel(() => import("./CommandPalette.jsx"), "CommandPalette");
export const CodeBrowserPanel = lazyPanel(() => import("./CodeBrowserPanel.jsx"), "CodeBrowserPanel");
export const OutpostSetup = lazyPanel(() => import("./OutpostSetup.jsx"), "OutpostSetup");
export const CanvasesPage = lazyPanel(loadCanvasLibrary, "CanvasesPage");
export const CanvasLibrary = lazyPanel(loadCanvasLibrary, "CanvasLibrary");
export const ImagesLibrary = lazyPanel(() => import("./ImagesPage.jsx"), "ImagesLibrary");
export const RoutinesPage = lazyPanel(() => import("./RoutinesPage.jsx"), "RoutinesPage");
export const FormBuilderPage = lazyPanel(() => import("./FormBuilderPage.jsx"), "FormBuilderPage");
export const MarkdownDocumentPage = lazyPanel(() => import("./MarkdownDocumentPage.jsx"), "MarkdownDocumentPage");
