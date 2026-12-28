import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { suggestGroceryExtraNames } from '@/lib/api/grocery-extras';

export const DESKTOP_SUGGESTIONS_MEDIA_QUERY =
  '(min-width: 1024px) and (hover: hover) and (pointer: fine)';

interface UseExtraSuggestionsOptions {
  extraName: string;
  setExtraName: (name: string) => void;
  composerIsEligible: boolean;
}

export function useExtraSuggestions({
  extraName,
  setExtraName,
  composerIsEligible,
}: UseExtraSuggestionsOptions) {
  const isDesktop = useMediaQuery(DESKTOP_SUGGESTIONS_MEDIA_QUERY);
  const suggestionsEnabled = composerIsEligible && isDesktop;
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [composerFocused, setComposerFocused] = useState(false);
  const [suggestionError, setSuggestionError] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);

  const suggestionGeneration = useRef(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const composerRef = useRef<HTMLDivElement | null>(null);

  const setComposerContainerNode = useCallback((node: HTMLDivElement | null) => {
    composerRef.current = node;
  }, []);

  const setComposerInputNode = useCallback((node: HTMLInputElement | null) => {
    inputRef.current = node;
  }, []);

  const focusInput = useCallback(() => {
    inputRef.current?.focus();
  }, []);

  const resetSuggestions = useCallback(() => {
    setSuggestions([]);
    setSuggestionsOpen(false);
    setActiveSuggestion(-1);
  }, []);

  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (!composerRef.current?.contains(event.target as Node)) {
        setSuggestionsOpen(false);
        setActiveSuggestion(-1);
      }
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);

  useEffect(() => {
    const query = extraName.trim();
    const generation = ++suggestionGeneration.current;
    if (!suggestionsEnabled || !composerFocused || query.length < 2) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSuggestions([]);
      setSuggestionsOpen(false);
      setActiveSuggestion(-1);
      setSuggestionError(false);
      return;
    }
    const timer = window.setTimeout(() => {
      void Promise.resolve(suggestGroceryExtraNames(query))
        .then((names) => {
          if (generation !== suggestionGeneration.current) return;
          const list = Array.isArray(names) ? names : [];
          setSuggestions(list.slice(0, 3));
          setSuggestionsOpen(list.length > 0);
          setActiveSuggestion(-1);
          setSuggestionError(false);
        })
        .catch(() => {
          if (generation !== suggestionGeneration.current) return;
          setSuggestions([]);
          setSuggestionsOpen(false);
          setSuggestionError(true);
        });
    }, 200);
    return () => window.clearTimeout(timer);
  }, [composerFocused, suggestionsEnabled, extraName]);

  const handleComposerBlurCapture = (event: React.FocusEvent<HTMLDivElement>) => {
    if (composerRef.current?.contains(event.relatedTarget as Node | null)) return;
    suggestionGeneration.current++;
    setComposerFocused(false);
    setSuggestionsOpen(false);
    setActiveSuggestion(-1);
  };

  const handleSelectSuggestion = (suggestion: string) => {
    setExtraName(suggestion);
    setSuggestionsOpen(false);
    setActiveSuggestion(-1);
    inputRef.current?.focus();
  };

  const handleComposerKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!suggestionsEnabled) return;
    if (event.key === 'Escape') {
      setSuggestionsOpen(false);
      setActiveSuggestion(-1);
    } else if (suggestions.length > 0 && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      setSuggestionsOpen(true);
      setActiveSuggestion((current) => {
        if (event.key === 'ArrowDown') return (current + 1) % suggestions.length;
        return current <= 0 ? suggestions.length - 1 : current - 1;
      });
    } else if (event.key === 'Enter' && suggestionsOpen && activeSuggestion >= 0) {
      event.preventDefault();
      const selected = suggestions[activeSuggestion];
      if (selected !== undefined) {
        setExtraName(selected);
      }
      setSuggestionsOpen(false);
      setActiveSuggestion(-1);
    }
  };

  return {
    suggestionsEnabled,
    suggestions,
    suggestionsOpen,
    setSuggestionsOpen,
    setComposerFocused,
    suggestionError,
    activeSuggestion,
    setComposerContainerNode,
    setComposerInputNode,
    focusInput,
    resetSuggestions,
    handleComposerBlurCapture,
    handleSelectSuggestion,
    handleComposerKeyDown,
  };
}
