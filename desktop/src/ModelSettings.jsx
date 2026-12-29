import { useEffect, useState } from "react";
import { IMAGE_PROVIDERS, normalizeImageProvider, normalizeOpenRouterImageModel } from "./imageProvider.js";
import { Plus } from "@phosphor-icons/react";
import { Button } from "./Button";
import { CustomSelect } from "./CustomSelect";
import { MODEL_EFFORTS } from "./ComposerModelPicker";
import { SettingRow, SettingsGroup, labelOnly } from "./SettingsLayout";
import { SettingsModelSearch } from "./SettingsModelSearch";
import { MAX_MODEL_FALLBACKS, normalizeModelFallbacks, updateModelFallbacks } from "./modelFallback";
import { moveFavoriteModel, normalizeFavoriteModels, toggleFavoriteModel } from "./modelFavorites";
import { listedModeModel, resolveWorkDefaultModel } from "./modeModels";
import { PROMPT_SUGGESTION_MODES, normalizePromptSuggestionMode } from "./promptSuggestion";
import { WORKING_SEND_MODES, normalizeWorkingSendMode } from "./workingSend.js";

const FALLBACK_TITLES = ["Fallback", "Second fallback", "Third fallback"];
const EFFORT_OPTIONS = MODEL_EFFORTS.map((item) => ({ value: item.value, label: item.label }));

function OpenRouterImageModelPicker({ value, onChange }) {
  const [catalog, setCatalog] = useState(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const selected = normalizeOpenRouterImageModel(value);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const next = await window.outpost.openRouterImageModels();
        if (!active) return;
        setCatalog(next);
        setError("");
      } catch (failure) {
        if (active) setError(failure.message);
      }
    }
    void load();
    const timer = setInterval(load, 5 * 60_000);
    return () => { active = false; clearInterval(timer); };
  }, [refresh]);

  const models = catalog?.models || [];
  const missing = catalog && !models.some((model) => model.value === selected);
  const detail = error || (missing ? "The saved model is unavailable. Choose another." : catalog?.stale
    ? "OpenRouter is unreachable. Showing the last loaded list."
    : "Generates images using your OpenRouter credits.");

  return (
    <SettingRow title="OpenRouter image model" detail={detail}>
      {models.length ? (
        <CustomSelect
          label="OpenRouter image model"
          value={selected}
          options={missing ? [{ value: selected, label: `${selected} (unavailable)` }, ...models] : models}
          onChange={onChange}
        />
      ) : error || catalog ? (
        <Button variant="text" onClick={() => setRefresh((current) => current + 1)}>Retry</Button>
      ) : <span role="status">Loading models…</span>}
    </SettingRow>
  );
}

function modelLabel(groups, choice) {
  const group = groups.find((item) => item.id === choice?.providerId);
  return group?.models?.find((model) => model.value === choice?.model)?.label || "";
}

/**
 * Settings > Models, chosen at /__qa/model-settings (7. One list, grouping C):
 * one list of rows under quiet New threads, Usage limits, and Composer
 * labels. Model pickers open the composer's model menu; a fallback's X shows
 * on hover, and Add fallback is a secondary button in the control column.
 */
export function ModelSettings({ aiConnection, modelGroups, preferences, onPreferenceChange, onAgentModelChange, saving = false, error = "", onOpenProviders }) {
  const [addingFallback, setAddingFallback] = useState(false);
  const hasConnectedModels = modelGroups.some((group) => group.models?.length);
  const agentModel = resolveWorkDefaultModel(aiConnection);
  // Only the folder model the user picked; empty means folders follow the Agent model.
  const folderModel = listedModeModel({ providerId: preferences.codeProviderId, model: preferences.codeModel }, modelGroups);
  const fallbacks = normalizeModelFallbacks(preferences.modelFallbacks);
  const favoriteModels = normalizeFavoriteModels(preferences.favoriteModels);
  const fallbackSlots = addingFallback && fallbacks.length < MAX_MODEL_FALLBACKS ? [...fallbacks, null] : fallbacks;
  const canAddFallback = !addingFallback && fallbacks.length < MAX_MODEL_FALLBACKS;
  const imageProvider = normalizeImageProvider(preferences.imageProvider);
  const imageProviders = IMAGE_PROVIDERS.map((provider) => ({
    ...provider,
    ...(provider.value === "auto" ? {}
      : !(aiConnection.savedProviderIds || []).includes(provider.value) ? { description: "Connect in Settings → Providers" }
        : provider.explicitOnly ? { description: "Uses OpenRouter credits" } : {}),
  }));

  function toggleFavorite(providerId, model) {
    onPreferenceChange("favoriteModels", toggleFavoriteModel(favoriteModels, providerId, model));
  }

  const modelMenuActions = {
    agentDefault: agentModel,
    folderDefault: folderModel,
    fallbacks,
    onMoveFavorite: (providerId, model, direction, visibleKeys) => {
      onPreferenceChange("favoriteModels", moveFavoriteModel(favoriteModels, providerId, model, direction, visibleKeys));
    },
    onSetAgentDefault: onAgentModelChange,
    onSetFolderDefault: (providerId, model) => onPreferenceChange({ codeProviderId: providerId, codeModel: model }),
    onToggleFallback: (providerId, model) => {
      const existing = fallbacks.findIndex((entry) => entry.providerId === providerId && entry.model === model);
      const next = existing >= 0
        ? updateModelFallbacks(fallbacks, existing, "", "")
        : updateModelFallbacks(fallbacks, fallbacks.length, providerId, model);
      onPreferenceChange("modelFallbacks", next);
    },
  };

  function setFallback(index, providerId, model) {
    onPreferenceChange("modelFallbacks", updateModelFallbacks(fallbacks, index, providerId, model));
    setAddingFallback(false);
  }

  function addFallbackButton(label) {
    return (
      <Button variant="secondary" size="sm" className="model-settings__add" disabled={saving} onClick={() => setAddingFallback(true)}>
        <Plus size={14} aria-hidden="true" />{label}
      </Button>
    );
  }

  return (
    <>
      <header>
        <h1>Models</h1>
        <p>Choose the models new threads start on. Add accounts in <button type="button" className="ai-model-settings__link" onClick={onOpenProviders}>Providers</button>.</p>
      </header>
      {hasConnectedModels ? (
        <>
          <SettingsGroup id="model-settings-new-threads" title="New threads">
            <SettingRow title="Agent model" detail="New Agent threads start on this.">
              <SettingsModelSearch
                variant="select"
                label="Agent model"
                providerId={agentModel.providerId}
                value={agentModel.model}
                groups={modelGroups}
                favoriteModels={favoriteModels}
                onToggleFavorite={toggleFavorite}
                modelMenuActions={modelMenuActions}
                onChange={onAgentModelChange}
                disabled={saving}
              />
            </SettingRow>
            <SettingRow title="Folder model" detail="New threads in a folder start on this.">
              <SettingsModelSearch
                variant="select"
                label="Folder model"
                providerId={folderModel.providerId}
                value={folderModel.model}
                groups={modelGroups}
                favoriteModels={favoriteModels}
                onToggleFavorite={toggleFavorite}
                modelMenuActions={modelMenuActions}
                placeholder={`Same as Agent (${modelLabel(modelGroups, agentModel) || "Agent model"})`}
                clearLabel="Same as Agent model"
                onChange={(providerId, model) => onPreferenceChange({ codeProviderId: providerId, codeModel: model })}
                onClear={() => onPreferenceChange({ codeProviderId: "", codeModel: "" })}
                disabled={saving}
              />
            </SettingRow>
            <SettingRow title="Effort" detail="How long the model thinks. Each chat can change it.">
              <CustomSelect
                label="Default effort"
                variant="plain"
                value={preferences.reasoningEffort || "medium"}
                options={EFFORT_OPTIONS}
                onChange={(value) => onPreferenceChange("reasoningEffort", value)}
              />
            </SettingRow>
            {error ? <p className="ai-model-settings__error" role="alert">{error}</p> : null}
          </SettingsGroup>

          {aiConnection.antigravity && (
            <SettingsGroup id="model-settings-image-generation" title="Image generation">
              <SettingRow title="Default image provider" detail="Name an image provider in your prompt to use it for one image.">
                <CustomSelect
                  label="Default image provider"
                  variant="plain"
                  value={imageProvider}
                  options={imageProviders}
                  onChange={(value) => onPreferenceChange("imageProvider", value)}
                />
              </SettingRow>
              {imageProvider === "openrouter" && window.outpost?.openRouterImageModels && (
                <OpenRouterImageModelPicker
                  value={preferences.openRouterImageModel}
                  onChange={(value) => onPreferenceChange("openRouterImageModel", value)}
                />
              )}
            </SettingsGroup>
          )}

          <SettingsGroup id="model-settings-usage-limits" title="Usage limits">
            {fallbackSlots.length ? fallbackSlots.map((fallback, index) => (
              <SettingRow
                key={fallback ? `${fallback.providerId}/${fallback.model}` : "adding"}
                title={FALLBACK_TITLES[index]}
                detail={index ? "Used if the one above is out too." : "Answers when a model is out of usage, until the limit resets."}
              >
                <SettingsModelSearch
                  variant="select"
                  label={FALLBACK_TITLES[index]}
                  providerId={fallback?.providerId || ""}
                  value={fallback?.model || ""}
                  groups={modelGroups}
                  favoriteModels={favoriteModels}
                  onToggleFavorite={toggleFavorite}
                  modelMenuActions={modelMenuActions}
                  defaultOpen={!fallback}
                  onChange={(providerId, model) => setFallback(index, providerId, model)}
                  removeLabel={fallback ? `Remove ${FALLBACK_TITLES[index].toLowerCase()}` : "Cancel adding a fallback"}
                  onRemove={() => (fallback ? setFallback(index, "", "") : setAddingFallback(false))}
                  disabled={saving}
                />
              </SettingRow>
            )) : (
              <SettingRow title="Fallback" detail="Answers when a model is out of usage, until the limit resets.">
                {addFallbackButton("Add fallback")}
              </SettingRow>
            )}
            {fallbackSlots.length && canAddFallback ? (
              <div className="app-setting-row model-settings__add-row">
                <span className="settings-control">{addFallbackButton("Add another")}</span>
              </div>
            ) : null}
          </SettingsGroup>

          <SettingsGroup id="model-settings-composer" title="Composer">
            <SettingRow title="Suggested replies" detail="A guess at your next message. Press Tab to use it.">
              <CustomSelect
                label="Suggested replies"
                variant="plain"
                value={normalizePromptSuggestionMode(preferences.promptSuggestions)}
                options={labelOnly(PROMPT_SUGGESTION_MODES)}
                onChange={(value) => onPreferenceChange("promptSuggestions", value)}
              />
            </SettingRow>
            <SettingRow title="Enter while a run works" detail="Queue waits for the run to end. Steer sends it now.">
              <CustomSelect
                label="Enter while a run works"
                variant="plain"
                value={normalizeWorkingSendMode(preferences.workingSend)}
                options={labelOnly(WORKING_SEND_MODES)}
                onChange={(value) => onPreferenceChange("workingSend", value)}
              />
            </SettingRow>
          </SettingsGroup>
        </>
      ) : (
        <p className="ai-model-settings__note">Connect a provider to choose models.</p>
      )}
    </>
  );
}
