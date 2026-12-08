import { builders } from '../../../src/testing/builders';
import { MOCK_IDS } from '../../../src/testing/mock-ids';
import type { MockCommonContext, MockHostingOccasion } from '../context';
import type { HostingHelpers } from '../hosting-helpers';

export async function registerFamilyRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;
  // GET /api/family
  await page.route('**/api/family', async (route) => {
    if (route.request().method() === 'GET') {
      await ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: ctx.familyMembers,
        }),
      });
    } else if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { name: string };
      const trimmed = (body.name || '').trim();
      if (!trimmed)
        return ctx.fulfill(route, {
          status: 400,
          json: { message: 'Family member name must not be empty.' },
        });
      const normalized = trimmed.toLowerCase();
      const duplicate = ctx.familyMembers.some(
        (m) => (m.name ?? '').trim().toLowerCase() === normalized
      );
      if (duplicate) {
        await ctx.fulfill(route, {
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            status: 409,
            message: 'A family member with this name already exists.',
          }),
        });
        return;
      }
      // Deterministic distinct GUIDs based on the shared test-member namespace.
      const id =
        MOCK_IDS.MEMBER_TEST.slice(0, -12) +
        String(Number(MOCK_IDS.MEMBER_TEST.slice(-12)) + ctx.createdMemberCount++).padStart(
          12,
          '0'
        );
      const member = builders.familyMember({
        id,
        name: trimmed,
        preferredLanguage: null,
      });
      ctx.familyMembers.push(member);
      await ctx.servingMock.membershipChanged();
      await ctx.fulfill(route, {
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ data: member }),
      });
    } else {
      await route.fallback();
    }
  });

  // GET /api/family/me - Dynamic based on cookie
  await page.route('**/api/family/me', async (route) => {
    const cookies = await page.context().cookies();
    const cookie = cookies.find((c) => c.name === 'x-family-member-id');
    const memberId = cookie?.value || MOCK_IDS.MEMBER_ALEX;
    const member = ctx.familyMembers.find(
      (candidate) => (candidate.id ?? '').toLowerCase() === memberId.toLowerCase()
    );

    await ctx.fulfill(route, {
      status: 200,
      contentType: 'application/json',
      headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate' },
      body: JSON.stringify({ data: member ?? builders.familyMember({ id: memberId }) }),
    });
  });

  // PUT /api/family/{id}/preferences
  await page.route('**/api/family/*/preferences', async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as {
        browseViewMode?: string | null;
        browseSortMode?: string | null;
        preferredLanguage?: string | null;
        cookingViewMode?: string | null;
        contrastMode?: string | null;
      } | null;
      const id = new URL(route.request().url()).pathname.split('/').at(-2);
      const current = ctx.familyMembers.find(
        (member) => (member.id ?? '').toLowerCase() === (id ?? '').toLowerCase()
      );
      if (!current) {
        await ctx.fulfill(route, {
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Family member not found.' }),
        });
        return;
      }

      const normalizedBrowse =
        typeof body?.browseViewMode === 'string' && body.browseViewMode.length > 0
          ? body.browseViewMode.trim().toLowerCase()
          : null;
      const normalizedSort =
        typeof body?.browseSortMode === 'string' && body.browseSortMode.length > 0
          ? body.browseSortMode.trim().toLowerCase()
          : null;
      const normalizedLang =
        typeof body?.preferredLanguage === 'string' && body.preferredLanguage.length > 0
          ? body.preferredLanguage.trim().toLowerCase()
          : null;
      const normalizedCooking =
        typeof body?.cookingViewMode === 'string' && body.cookingViewMode.length > 0
          ? body.cookingViewMode.trim().toLowerCase()
          : null;
      const normalizedContrast =
        typeof body?.contrastMode === 'string' && body.contrastMode.length > 0
          ? body.contrastMode.trim().toLowerCase()
          : null;

      const browseInvalid =
        typeof body?.browseViewMode === 'string' &&
        body.browseViewMode.length > 0 &&
        normalizedBrowse !== 'stack' &&
        normalizedBrowse !== 'list';
      const sortInvalid =
        typeof body?.browseSortMode === 'string' &&
        body.browseSortMode.length > 0 &&
        normalizedSort !== 'alphabetical' &&
        normalizedSort !== 'smart';
      const langInvalid =
        typeof body?.preferredLanguage === 'string' &&
        body.preferredLanguage.length > 0 &&
        normalizedLang !== 'en' &&
        normalizedLang !== 'fr';
      const cookingInvalid =
        typeof body?.cookingViewMode === 'string' &&
        body.cookingViewMode.length > 0 &&
        normalizedCooking !== 'step-by-step' &&
        normalizedCooking !== 'all-steps';
      const contrastInvalid =
        typeof body?.contrastMode === 'string' &&
        body.contrastMode.length > 0 &&
        normalizedContrast !== 'standard' &&
        normalizedContrast !== 'high';
      const noneSupplied =
        !normalizedBrowse &&
        !normalizedSort &&
        !normalizedLang &&
        !normalizedCooking &&
        !normalizedContrast;

      if (
        browseInvalid ||
        sortInvalid ||
        langInvalid ||
        cookingInvalid ||
        contrastInvalid ||
        noneSupplied
      ) {
        await ctx.fulfill(route, {
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'The supplied preference value is invalid.' }),
        });
        return;
      }

      const updated = {
        ...current,
        ...(normalizedBrowse ? { browseViewMode: normalizedBrowse as 'stack' | 'list' } : {}),
        ...(normalizedSort ? { browseSortMode: normalizedSort as 'alphabetical' | 'smart' } : {}),
        ...(normalizedLang ? { preferredLanguage: normalizedLang as any } : {}),
        ...(normalizedCooking
          ? { cookingViewMode: normalizedCooking as 'step-by-step' | 'all-steps' }
          : {}),
        ...(normalizedContrast ? { contrastMode: normalizedContrast as 'standard' | 'high' } : {}),
        updatedAt: new Date(),
      };
      Object.assign(current, updated);
      await ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: updated,
        }),
      });
    } else {
      await route.fallback();
    }
  });

  // PUT /api/family/{id} and DELETE /api/family/{id}
  await page.route('**/api/family/*', async (route) => {
    if (route.request().method() === 'PUT') {
      const id = new URL(route.request().url()).pathname.split('/')[3] ?? '';
      const current = ctx.familyMembers.find(
        (member) => (member.id ?? '').toLowerCase() === id.toLowerCase()
      );
      if (!current) {
        await ctx.fulfill(route, {
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Family member not found.' }),
        });
        return;
      }
      const body = route.request().postDataJSON() as { name?: string } | null;
      const trimmed = (body?.name ?? '').trim();
      if (trimmed) {
        current.name = trimmed;
      }
      current.updatedAt = new Date();
      await ctx.fulfill(route, {
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: current }),
      });
    } else if (route.request().method() === 'DELETE') {
      const id = new URL(route.request().url()).pathname.split('/')[3] ?? '';
      const index = ctx.familyMembers.findIndex(
        (member) => (member.id ?? '').toLowerCase() === id.toLowerCase()
      );
      if (index < 0)
        return ctx.fulfill(route, {
          status: 404,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'Family member not found.' }),
        });
      const removedMember = ctx.familyMembers[index]!;
      const removedMemberId = (removedMember.id ?? id).toLowerCase();
      ctx.familyMembers.splice(index, 1);

      const affectedHostingOccasions: MockHostingOccasion[] = [];
      for (const occ of ctx.hostingOccasions.values()) {
        if (occ.status === 'cancelled' || occ.supperDate < ctx.scheduleCalendar.today) continue;
        let changed = false;
        for (const p of occ.participants) {
          if (
            p.kind === 'household' &&
            p.active &&
            p.familyMemberId?.toLowerCase() === removedMemberId
          ) {
            p.active = false;
            p.dietaryRestrictions = null;
            p.dietaryRestrictionsFrom = null;
            p.dietaryRestrictionsUpdatedAt = null;
            delete occ.votes[p.id];
            for (const [tokenKey, tokenRec] of ctx.hostingGuestTokens.entries()) {
              if (tokenRec.occasionId === occ.id && tokenRec.participantId === p.id) {
                ctx.hostingGuestTokens.delete(tokenKey);
              }
            }
            changed = true;
          }
        }
        if (changed) {
          occ.version++;
          ctx.scheduleRevision++;
          hosting.syncHostingScheduleEntry(occ);
          hosting.syncOccasionPortions(occ);
          affectedHostingOccasions.push(occ);
        }
      }

      await ctx.servingMock.membershipChanged();
      await ctx.fulfill(route, { status: 204 });
      for (const occ of affectedHostingOccasions) {
        await hosting.emitHostingUpdated(occ, true);
      }
    } else {
      await route.fallback();
    }
  });
}
