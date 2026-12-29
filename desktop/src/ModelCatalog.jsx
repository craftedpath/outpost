import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ArrowsClockwise,
  Check,
  Copy,
  Cpu,
  Folder,
  MagnifyingGlass,
  Sparkle,
  X,
} from "@phosphor-icons/react";
import { ContextMenu } from "./ContextMenu";
import { MotionTabs } from "./Motion";
import { filterComposerModelGroups } from "./composerModelSearch";
import { Input } from "./Input";
import { MAX_MODEL_FALLBACKS, normalizeModelFallbacks } from "./modelFallback";
import {
  FAVORITES_PROVIDER_ID,
  favoriteModelKey,
  normalizeFavoriteModels,
  resolveFavoriteModelItems,
} from "./modelFavorites";
import { ProviderIcon } from "./ProviderIcon";

export function compactModelLabel(label = "") {
  return label.replace(/^GPT-/i, "");
}

function FavoriteStarIcon({ size = 16, active = false }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={active ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth={active ? 1.4 : 1.7}
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3.3 L14.41 9.18 L20.75 9.66 L15.9 13.77 L17.41 19.94 L12 16.6 L6.59 19.94 L8.1 13.77 L3.25 9.66 L9.59 9.18 Z" />
    </svg>
  );
}

function copyText(text) {
  if (!text) return;
  navigator.clipboard?.writeText?.(text)?.catch?.(() => {});
}

/**
 * The model list shared by the composer's model menu and the Settings model
 * pickers: a provider rail on the left (with Favorites pinned at the top), the
 * chosen provider's models on the right, and a search button that searches
 * every provider. It starts fresh each time it mounts, on Favorites when any
 * saved favorite is available, or on the current model's provider. `clearOption`
 * ({ label, onSelect }) adds a first row, such as None, that clears the choice.
 */
export function ModelCatalog({
  groups = [],
  providerId,
  value,
  onSelect,
  favoriteModels = [],
  onToggleFavorite = null,
  modelMenuActions = null,
  popupGroupId = undefined,
  clearOption = null,
  autoFocusSearch = false,
}) {
  const [modelQuery, setModelQuery] = useState("");
  const [requestedModelSearchOpen, setModelSearchOpen] = useState(autoFocusSearch);
  const [contextMenu, setContextMenu] = useState(null);
  const availableFavorites = useMemo(
    () => resolveFavoriteModelItems(groups, favoriteModels),
    [groups, favoriteModels],
  );
  const availableFavoriteKeys = useMemo(
    () => new Set(availableFavorites.map((item) => favoriteModelKey(item.providerId, item.model.value))),
    [availableFavorites],
  );
  const favoriteKeys = useMemo(
    () => new Set(normalizeFavoriteModels(favoriteModels).map((item) => favoriteModelKey(item.providerId, item.model))),
    [favoriteModels],
  );
  const canFavorite = typeof onToggleFavorite === "function";
  const hasProviderRail = groups.length > 1;
  const showFavoritesTab = hasProviderRail && (canFavorite || availableFavorites.length > 0);
  const [providerFilter, setProviderFilter] = useState(() => {
    if (showFavoritesTab && availableFavorites.length > 0) return FAVORITES_PROVIDER_ID;
    return groups.some((group) => group.id === providerId) ? providerId : groups[0]?.id || "";
  });
  const searchInputRef = useRef(null);
  const modelSearchOpen = groups.length === 1 || requestedModelSearchOpen;
  const showProviderRail = hasProviderRail && !modelSearchOpen;
  const viewingFavoritesTab = showProviderRail && showFavoritesTab && providerFilter === FAVORITES_PROVIDER_ID;
  const showInlineFavorites = !showProviderRail && !modelQuery.trim() && availableFavorites.length > 0;
  const visibleModelGroups = useMemo(
    () => (viewingFavoritesTab ? [] : filterComposerModelGroups(groups, modelSearchOpen ? modelQuery : "", showProviderRail ? providerFilter : "")),
    [groups, modelQuery, modelSearchOpen, providerFilter, showProviderRail, viewingFavoritesTab],
  );
  const hasSelection = groups.some((group) => group.id === providerId && group.models.some((model) => model.value === value));

  useEffect(() => {
    if (providerFilter === FAVORITES_PROVIDER_ID && showFavoritesTab) return;
    if (!groups.some((group) => group.id === providerFilter)) {
      setProviderFilter(showFavoritesTab && availableFavorites.length > 0 ? FAVORITES_PROVIDER_ID : groups[0]?.id || "");
    }
  }, [availableFavorites.length, groups, providerFilter, showFavoritesTab]);

  useEffect(() => {
    if (modelSearchOpen) searchInputRef.current?.focus();
  }, [modelSearchOpen]);

  function openModelContextMenu(event, optionProviderId, option, providerLabel, { fromFavorites = false } = {}) {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const hasPointer = event.clientX > 0 || event.clientY > 0;
    setContextMenu({
      point: hasPointer ? { x: event.clientX, y: event.clientY } : { x: rect.left + 24, y: rect.bottom },
      providerId: optionProviderId,
      providerLabel,
      option,
      fromFavorites,
    });
  }

  const contextMenuItems = useMemo(() => {
    if (!contextMenu) return [];
    const { providerId: targetProvider, providerLabel, option, fromFavorites } = contextMenu;
    const key = favoriteModelKey(targetProvider, option.value);
    const isFavorite = favoriteKeys.has(key);
    const favoriteIndex = availableFavorites.findIndex(
      (item) => favoriteModelKey(item.providerId, item.model.value) === key,
    );
    const items = [];

    if (canFavorite) {
      const ToggleIcon = ({ size }) => <FavoriteStarIcon size={size} active={isFavorite} />;
      items.push({
        id: "toggle-favorite",
        label: isFavorite ? "Remove from favorites" : "Add to favorites",
        icon: ToggleIcon,
        onSelect: () => onToggleFavorite(targetProvider, option.value),
      });
    }

    if (isFavorite && modelMenuActions?.onMoveFavorite && availableFavorites.length > 1) {
      if (favoriteIndex > 0) {
        items.push({
          id: "move-favorite-up",
          label: "Move up in favorites",
          icon: ArrowUp,
          onSelect: () => modelMenuActions.onMoveFavorite(targetProvider, option.value, -1, availableFavoriteKeys),
        });
      }
      if (favoriteIndex !== -1 && favoriteIndex < availableFavorites.length - 1) {
        items.push({
          id: "move-favorite-down",
          label: "Move down in favorites",
          icon: ArrowDown,
          onSelect: () => modelMenuActions.onMoveFavorite(targetProvider, option.value, 1, availableFavoriteKeys),
        });
      }
    }

    const defaultsGroup = [];
    if (modelMenuActions?.onSetAgentDefault) {
      const isAgentDefault = modelMenuActions.agentDefault?.providerId === targetProvider
        && modelMenuActions.agentDefault?.model === option.value;
      defaultsGroup.push({
        id: "set-agent-default",
        label: "Set as Agent default",
        icon: Sparkle,
        hint: isAgentDefault ? "Current" : undefined,
        disabled: isAgentDefault,
        onSelect: () => modelMenuActions.onSetAgentDefault(targetProvider, option.value),
      });
    }
    if (modelMenuActions?.onSetFolderDefault) {
      const isFolderDefault = modelMenuActions.folderDefault?.providerId === targetProvider
        && modelMenuActions.folderDefault?.model === option.value;
      defaultsGroup.push({
        id: "set-folder-default",
        label: "Set as Folder default",
        icon: Folder,
        hint: isFolderDefault ? "Current" : undefined,
        disabled: isFolderDefault,
        onSelect: () => modelMenuActions.onSetFolderDefault(targetProvider, option.value),
      });
    }
    if (modelMenuActions?.onToggleFallback) {
      const fallbacks = normalizeModelFallbacks(modelMenuActions.fallbacks);
      const isFallback = fallbacks.some((entry) => entry.providerId === targetProvider && entry.model === option.value);
      const full = !isFallback && fallbacks.length >= MAX_MODEL_FALLBACKS;
      defaultsGroup.push({
        id: "toggle-fallback",
        label: isFallback ? "Remove fallback" : "Add as fallback",
        icon: ArrowsClockwise,
        hint: full ? "Max 3" : undefined,
        disabled: full,
        onSelect: () => modelMenuActions.onToggleFallback(targetProvider, option.value),
      });
    }
    if (defaultsGroup.length) {
      defaultsGroup[0].separatorBefore = items.length > 0;
      items.push(...defaultsGroup);
    }

    const utilGroup = [];
    if (hasProviderRail && (fromFavorites || modelSearchOpen) && groups.some((group) => group.id === targetProvider)) {
      utilGroup.push({
        id: "show-provider",
        label: `Show in ${providerLabel || targetProvider}`,
        icon: ArrowRight,
        onSelect: () => {
          setModelQuery("");
          setModelSearchOpen(false);
          setProviderFilter(targetProvider);
        },
      });
    }
    utilGroup.push({
      id: "copy-model-id",
      label: "Copy model ID",
      icon: Copy,
      onSelect: () => {
        copyText(option.value);
        modelMenuActions?.onCopyModelId?.(option.value, targetProvider);
      },
    });
    if (utilGroup.length) {
      utilGroup[0].separatorBefore = items.length > 0;
      items.push(...utilGroup);
    }

    return items;
  }, [
    availableFavoriteKeys,
    availableFavorites,
    canFavorite,
    contextMenu,
    favoriteKeys,
    groups,
    hasProviderRail,
    modelMenuActions,
    modelSearchOpen,
    onToggleFavorite,
  ]);

  function renderOption(
    optionProviderId,
    option,
    { showProviderIcon = false, providerLabel = "", keyPrefix = "", allowInlineFavorite = canFavorite, fromFavorites = false } = {},
  ) {
    const isSelected = optionProviderId === providerId && option.value === value;
    const isFavorite = favoriteKeys.has(favoriteModelKey(optionProviderId, option.value));
    const displayLabel = compactModelLabel(option.label);
    const isMenuOpen = contextMenu?.providerId === optionProviderId
      && contextMenu?.option?.value === option.value
      && contextMenu?.fromFavorites === fromFavorites;

    function handleContextMenu(event) {
      openModelContextMenu(event, optionProviderId, option, providerLabel, { fromFavorites });
    }

    function handleKeyDown(event) {
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        openModelContextMenu(event, optionProviderId, option, providerLabel, { fromFavorites });
      }
    }

    if (!allowInlineFavorite && !showProviderIcon && !canFavorite) {
      return (
        <button
          key={`${keyPrefix}${optionProviderId}:${option.value}`}
          type="button"
          className={isSelected ? "is-selected" : ""}
          onContextMenu={handleContextMenu}
          onKeyDown={handleKeyDown}
          onClick={() => onSelect(optionProviderId, option.value)}
        >
          <span><strong>{displayLabel}</strong><small>{option.description}</small></span>
          {isSelected && <Check size={16} weight="bold" />}
        </button>
      );
    }

    return (
      <div
        key={`${keyPrefix}${optionProviderId}:${option.value}`}
        className={`composer-model-picker__row${isSelected ? " is-selected" : ""}${isFavorite ? " is-favorite" : ""}${allowInlineFavorite ? " has-favorite-toggle" : ""}${isMenuOpen ? " is-menu-open" : ""}`}
        onContextMenu={handleContextMenu}
      >
        <button
          type="button"
          className={`composer-model-picker__option${isSelected ? " is-selected" : ""}${showProviderIcon ? " has-provider" : ""}`}
          title={showProviderIcon && providerLabel ? `${option.label} (${providerLabel})` : undefined}
          onKeyDown={handleKeyDown}
          onClick={() => onSelect(optionProviderId, option.value)}
        >
          {showProviderIcon && (
            <span className="composer-model-picker__option-provider" aria-hidden="true">
              <ProviderIcon providerId={optionProviderId} fallback={<Cpu size={14} aria-hidden="true" />} />
            </span>
          )}
          <span className="composer-model-picker__option-text">
            <strong>{displayLabel}</strong>
            {option.description ? <small>{option.description}</small> : null}
          </span>
          {isSelected && <Check className="composer-model-picker__check" size={16} weight="bold" />}
        </button>
        {allowInlineFavorite && (
          <button
            type="button"
            className={`composer-model-picker__star${isFavorite ? " is-favorite" : ""}`}
            aria-label={isFavorite ? `Remove ${displayLabel} from favorites` : `Favorite ${displayLabel}`}
            aria-pressed={isFavorite}
            title={isFavorite ? "Remove from favorites" : "Add to favorites"}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => onToggleFavorite(optionProviderId, option.value)}
          >
            <FavoriteStarIcon size={14} active={isFavorite} />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={`composer-model-picker__catalog${modelSearchOpen ? " is-searching" : ""}`}>
      <div className={`composer-model-picker__search${modelSearchOpen ? " is-open" : ""}`}>
        {!modelSearchOpen && (
          <button
            type="button"
            className="composer-model-picker__search-open"
            aria-label="Search models"
            aria-expanded="false"
            onClick={() => setModelSearchOpen(true)}
          />
        )}
        <MagnifyingGlass size={16} aria-hidden="true" />
        <Input
          ref={searchInputRef}
          kind="search"
          value={modelQuery}
          onChange={(event) => setModelQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setModelQuery("");
              setModelSearchOpen(false);
              return;
            }
            const firstMatch = showInlineFavorites
              ? availableFavorites[0]
              : visibleModelGroups[0]?.models[0]
                ? { providerId: visibleModelGroups[0].id, model: visibleModelGroups[0].models[0] }
                : null;
            if (event.key !== "Enter" || !firstMatch) {
              return;
            }
            event.preventDefault();
            onSelect(firstMatch.providerId, firstMatch.model.value);
          }}
          placeholder="Search models"
          aria-label="Search models"
          tabIndex={modelSearchOpen ? undefined : -1}
          autoComplete="off"
        />
        {(hasProviderRail || modelQuery) && <button
          type="button"
          className="composer-model-picker__search-close"
          aria-label={hasProviderRail ? "Close search" : "Clear search"}
          tabIndex={modelSearchOpen ? undefined : -1}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => {
            setModelQuery("");
            setModelSearchOpen(false);
          }}
        >
          <X size={14} weight="bold" />
        </button>}
      </div>
      {hasProviderRail && (
        <MotionTabs className="composer-model-picker__providers" role="tablist" aria-label="Filter by provider" aria-hidden={modelSearchOpen || undefined} inert={modelSearchOpen || undefined}>
          {showFavoritesTab && (
            <button
              type="button"
              role="tab"
              className={`composer-model-picker__favorites-tab${providerFilter === FAVORITES_PROVIDER_ID ? " is-selected" : ""}`}
              aria-selected={providerFilter === FAVORITES_PROVIDER_ID}
              aria-label="Favorites"
              title="Favorites"
              onClick={() => setProviderFilter(FAVORITES_PROVIDER_ID)}
            >
              <FavoriteStarIcon size={16} active={providerFilter === FAVORITES_PROVIDER_ID} />
            </button>
          )}
          {groups.map((group) => {
            const selectedProvider = group.id === providerFilter;
            return (
              <button
                key={group.id}
                type="button"
                role="tab"
                className={selectedProvider ? "is-selected" : ""}
                aria-selected={selectedProvider}
                aria-label={group.label}
                title={group.label}
                onClick={() => setProviderFilter(group.id)}
              >
                <ProviderIcon providerId={group.id} fallback={<Cpu size={20} aria-hidden="true" />} />
              </button>
            );
          })}
        </MotionTabs>
      )}
      <div className="composer-model-picker__models">
        <div className="composer-model-picker__option-list">
          {clearOption && !modelQuery ? (
            <section aria-label={clearOption.label}>
              <button type="button" className={hasSelection ? "" : "is-selected"} onClick={clearOption.onSelect}><span><strong>{clearOption.label}</strong></span>{!hasSelection && <Check size={16} weight="bold" />}</button>
            </section>
          ) : null}
          {viewingFavoritesTab ? (
            availableFavorites.length ? (
              <section aria-label="Favorites">
                {availableFavorites.map((item) => renderOption(item.providerId, item.model, {
                  showProviderIcon: true,
                  providerLabel: item.providerLabel,
                  keyPrefix: "fav:",
                  allowInlineFavorite: false,
                  fromFavorites: true,
                }))}
              </section>
            ) : (
              <p className="composer-model-picker__empty" role="status">Right-click or star models to keep them here</p>
            )
          ) : (
            <>
              {showInlineFavorites && (
                <section aria-label="Favorites">
                  <strong>Favorites</strong>
                  {availableFavorites.map((item) => renderOption(item.providerId, item.model, {
                    showProviderIcon: groups.length > 1,
                    providerLabel: item.providerLabel,
                    keyPrefix: "fav:",
                    allowInlineFavorite: false,
                    fromFavorites: true,
                  }))}
                </section>
              )}
              {visibleModelGroups.map((group) => (
                <section key={group.id} aria-label={group.label}>
                  {!showProviderRail && <strong>{group.label}</strong>}
                  {group.models.map((option) => renderOption(group.id, option, { providerLabel: group.label }))}
                </section>
              ))}
              {!visibleModelGroups.length && !showInlineFavorites && <p className="composer-model-picker__empty" role="status">No models found</p>}
            </>
          )}
        </div>
      </div>
      <ContextMenu
        label={contextMenu ? `${compactModelLabel(contextMenu.option.label)} actions` : "Model actions"}
        point={contextMenu?.point || null}
        items={contextMenuItems}
        groupId={popupGroupId}
        onRequestClose={() => setContextMenu(null)}
      />
    </div>
  );
}
