import { useFamilyStore } from '@/store/familyStore';
import { apiClient, requestAdapter } from '../api-client';
import { demoFetch } from '../demo-session';
import type { TrashItem } from './types';

export async function getTrashItems(): Promise<TrashItem[]> {
  const result = await apiClient.api.recipes.trash.get();
  const items = (result?.data as { items?: unknown[] } | null | undefined)?.items ?? [];
  return items.map((item: unknown) => {
    const i = item as Record<string, unknown>;
    return {
      id: (i.id as string) || '',
      name: (i.name as string | null) ?? null,
      imageUrl: (i.imageUrl as string | null) ?? null,
      deletedAt:
        i.deletedAt instanceof Date ? i.deletedAt.toISOString() : (i.deletedAt as string) || '',
      deletedBy: (i.deletedBy as string | null) ?? null,
    };
  });
}

export async function restoreRecipe(id: string): Promise<void> {
  await apiClient.api.recipes.byId(id as any).restore.post();
}

export async function purgeRecipe(id: string, elevatedPin: string): Promise<void> {
  // Use native fetch to ensure we can catch non-2xx status codes reliably in tests
  const response = await demoFetch(`${requestAdapter.baseUrl}/api/recipes/${id}/purge`, {
    method: 'DELETE',
    headers: {
      'X-Elevated-Pin': elevatedPin,
      'X-Family-Member-Id': useFamilyStore.getState().selectedFamilyMemberId || '',
    },
  });

  if (!response.ok) {
    throw new Error(`Purge failed with status ${response.status}`);
  }
}
