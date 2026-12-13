import {
  type AuthenticationProvider,
  type RequestInformation,
} from '@microsoft/kiota-abstractions';
import { FetchRequestAdapter, HttpClient } from '@microsoft/kiota-http-fetchlibrary';

import { demoFetch } from './demo-session';
import { createApiClient, type ApiClient } from './generated/apiClient';
import { useFamilyStore } from '@/store/familyStore';
import { getFamilyMemberIdCookie } from '@/lib/identity/cookie';

class HearthAuthProvider implements AuthenticationProvider {
  public authenticateRequest(request: RequestInformation): Promise<void> {
    const familyMemberId =
      useFamilyStore.getState().selectedFamilyMemberId || getFamilyMemberIdCookie();
    if (familyMemberId) {
      request.headers.add('X-Family-Member-Id', familyMemberId);
    }

    return Promise.resolve();
  }
}

const authProvider = new HearthAuthProvider();

export const requestAdapter = new FetchRequestAdapter(
  authProvider,
  undefined,
  undefined,
  new HttpClient(demoFetch)
);

requestAdapter.baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? '';

export const apiClient: ApiClient = createApiClient(requestAdapter);
