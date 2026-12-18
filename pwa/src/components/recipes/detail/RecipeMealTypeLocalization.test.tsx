import { createRef } from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/locales';
import type { Recipe } from '@/lib/api/recipes';
import { RecipeDetailHeroAndHeader } from './RecipeDetailHeroAndHeader';
import { RecipeEditorMetadataFields } from './RecipeEditorMetadataFields';

describe('Recipe Detail meal-type localization', () => {
  afterEach(() => {
    setLocale('en');
  });

  const editorProps = {
    isSavingRecipe: false,
    draftName: 'Tourtière',
    onDraftNameChange: vi.fn(),
    draftCuisineType: 'Québécoise',
    onDraftCuisineTypeChange: vi.fn(),
    draftTotalTime: '60',
    onDraftTotalTimeChange: vi.fn(),
    totalTimeInvalid: false,
    parsedDraftTotalTimeMinutes: 60,
    draftMealTypes: ['Supper', 'Holiday'] as ('Supper' | 'Holiday')[],
    onToggleMealType: vi.fn(),
    draftDescription: 'Traditional meat pie',
    onDraftDescriptionChange: vi.fn(),
  };

  it('localizes meal-type badges on RecipeDetailHeroAndHeader in French while keeping stable testIds', () => {
    setLocale('fr');
    const recipe: Recipe = {
      id: '550e8400-e29b-41d4-a716-446655440999',
      name: 'Tourtière',
      description: 'Traditional meat pie',
      imageUrl: '',
      totalTime: 'PT60M',
      rating: 5,
      sourceType: 'url',
      canReimport: false,
      imageCount: 0,
      finishedDishIndex: 0,
      isReady: true,
      cuisineType: 'Québécoise',
      mealTypes: ['Supper', 'Sides', 'Celebration', 'Holiday', 'Party'],
      ingredients: [],
      recipeInstructions: [],
    };

    render(
      <RecipeDetailHeroAndHeader
        recipe={recipe}
        isEditing={false}
        isScrollableStatusBanner={false}
        messageTone="status"
        failedHero={null}
        onFailedHero={vi.fn()}
        readyTime={null}
        shareError={null}
        originalButtonRef={createRef()}
        heroPhotoButtonRef={createRef()}
        fileInputRef={createRef()}
        onOpenOriginalPhotos={vi.fn()}
        onOpenHeroPhoto={vi.fn()}
        onOpenIssueReview={vi.fn()}
        onHeroRegenerate={vi.fn()}
        onHeroCameraClick={vi.fn()}
        onFileChange={vi.fn()}
        editorMetadataProps={editorProps}
      />
    );

    expect(screen.getByTestId('recipe-detail-meal-type-supper')).toHaveTextContent('Souper');
    expect(screen.getByTestId('recipe-detail-meal-type-sides')).toHaveTextContent(
      'Accompagnements'
    );
    expect(screen.getByTestId('recipe-detail-meal-type-celebration')).toHaveTextContent(
      'Célébration'
    );
    expect(screen.getByTestId('recipe-detail-meal-type-holiday')).toHaveTextContent('Fêtes');
    expect(screen.getByTestId('recipe-detail-meal-type-party')).toHaveTextContent('Fête');
  });

  it('localizes all 13 meal-type pills in RecipeEditorMetadataFields in French while keeping stable testIds', () => {
    setLocale('fr');

    render(<RecipeEditorMetadataFields {...editorProps} />);

    const expected: Record<string, string> = {
      breakfast: 'Petit déjeuner',
      brunch: 'Brunch',
      snack: 'Collation',
      lunch: 'Déjeuner',
      supper: 'Souper',
      sides: 'Accompagnements',
      dessert: 'Dessert',
      appetizer: 'Entrée',
      beverage: 'Boisson',
      celebration: 'Célébration',
      holiday: 'Fêtes',
      tradition: 'Tradition',
      party: 'Fête',
    };

    for (const [slug, label] of Object.entries(expected)) {
      expect(screen.getByTestId(`recipe-edit-meal-type-pill-${slug}`)).toHaveTextContent(label);
    }
  });
});
