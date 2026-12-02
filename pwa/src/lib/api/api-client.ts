import {
  type AuthenticationProvider,
  type RequestInformation,
} from '@microsoft/kiota-abstractions';
import { FetchRequestAdapter, HttpClient } from '@microsoft/kiota-http-fetchlibrary';

import { demoFetch } from './demo-session';
import { createApiClient, type ApiClient } from './generated/apiClient';
import { useFamilyStore } from '@/store/familyStore';
import { getFamilyMemberIdCookie } from '@/lib/identity/cookie';

/**
 * Custom AuthenticationProvider to inject identity headers.
 */
class HearthAuthProvider implements AuthenticationProvider {
  public authenticateRequest(request: RequestInformation): Promise<void> {
    // Inject Family Member ID for identity gating
    const familyMemberId =
      useFamilyStore.getState().selectedFamilyMemberId || getFamilyMemberIdCookie();
    if (familyMemberId) {
      request.headers.add('X-Family-Member-Id', familyMemberId);
    }

    return Promise.resolve();
  }
}

// Create our custom authentication provider
const authProvider = new HearthAuthProvider();

// Create the request adapter using the custom auth provider
export const requestAdapter = new FetchRequestAdapter(
  authProvider,
  undefined,
  undefined,
  new HttpClient(demoFetch)
);

// Set the base URL from the environment variable, defaulting to "" (relative, same-origin via Traefik)
// Note: API routes already include the /api prefix (e.g. /api/schedule), so the base URL should not add it again.
requestAdapter.baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? '';

// Create and export the API client
export const apiClient: ApiClient = createApiClient(requestAdapter);
