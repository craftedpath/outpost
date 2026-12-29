import { useEffect, useMemo, useRef, useState } from "react";
import { remotePlaces, remoteThreadProjection } from "./remoteProjection.js";

const NO_SUBSCRIPTIONS = { active: false, keys: [] };

/**
 * Connects the renderer to Outpost Remote in the main process. While a phone is
 * connected it publishes the places list and the threads the phone has open,
 * and it runs the commands the phone sends (send, stop, answer) through
 * `onCommand`, which uses the same paths as the composer.
 *
 * Publishing happens in effects on state changes, not on timers, so it keeps
 * working while the window is hidden and Chromium throttles timers.
 */
export function useRemoteBridge({ bots, selectedId, hydrated, onCommand, catalog = null, describeModel = null, cloudStarts = null }) {
  const [subscriptions, setSubscriptions] = useState(NO_SUBSCRIPTIONS);
  const commandRef = useRef(onCommand);
  commandRef.current = onCommand;
  const publishedRef = useRef({ placesJson: "", catalogJson: "", sources: new Map(), describeModel: null, cloudStarts: null });

  useEffect(() => window.outpost?.onRemoteSubscriptions?.((next) => {
    publishedRef.current = { placesJson: "", catalogJson: "", sources: new Map(), describeModel: null, cloudStarts: null };
    setSubscriptions(next?.active ? { active: true, keys: Array.isArray(next.keys) ? next.keys : [] } : NO_SUBSCRIPTIONS);
  }), []);

  useEffect(() => window.outpost?.onRemoteCommand?.(async ({ requestId, command }) => {
    try {
      const result = await commandRef.current(command);
      window.outpost.remoteCommandResult({ requestId, ok: true, result: result ?? null });
    } catch (error) {
      window.outpost.remoteCommandResult({ requestId, ok: false, error: error?.message || "Outpost could not do that." });
    }
  }), []);

  // Commands wait for the full workspace, never a startup preview.
  useEffect(() => {
    if (hydrated) window.outpost?.remoteRendererReady?.();
  }, [hydrated]);

  const places = useMemo(
    () => (hydrated && subscriptions.active ? remotePlaces(bots, { selectedId }) : null),
    [bots, hydrated, selectedId, subscriptions.active],
  );

  useEffect(() => {
    if (!places || !window.outpost?.remotePublish) return;
    const published = publishedRef.current;
    const update = {};
    const placesJson = JSON.stringify(places);
    if (placesJson !== published.placesJson) {
      published.placesJson = placesJson;
      update.places = places;
    }
    const catalogJson = catalog ? JSON.stringify(catalog) : "";
    if (catalog && catalogJson !== published.catalogJson) {
      published.catalogJson = catalogJson;
      update.catalog = catalog;
    }
    // A new model resolver (catalog or default change) can change every thread's model label, and a
    // cloud start changes where its thread runs. Neither replaces the conversation.
    if (published.describeModel !== describeModel || published.cloudStarts !== cloudStarts) {
      published.describeModel = describeModel;
      published.cloudStarts = cloudStarts;
      published.sources = new Map();
    }
    const threads = {};
    for (const key of subscriptions.keys) {
      const placeId = key.slice(0, key.lastIndexOf("|"));
      const source = bots.find((bot) => bot.id === placeId) || null;
      // Conversations are replaced, never mutated: an unchanged object means an unchanged thread.
      if (published.sources.has(key) && published.sources.get(key) === source) continue;
      published.sources.set(key, source);
      threads[key] = remoteThreadProjection(bots, key, { describeModel, cloudStarts });
    }
    if (Object.keys(threads).length) update.threads = threads;
    if (update.places || update.threads || update.catalog) window.outpost.remotePublish(update);
  }, [bots, places, subscriptions, catalog, describeModel, cloudStarts]);
}
