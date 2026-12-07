export interface FamilyMember {
  id: string;
  name: string;
  browseViewMode?: 'stack' | 'list';
  browseSortMode?: 'alphabetical' | 'smart' | null;
  cookingViewMode?: 'step-by-step' | 'all-steps' | null;
  preferredLanguage?: string;
  contrastMode?: 'standard' | 'high' | null;
}
