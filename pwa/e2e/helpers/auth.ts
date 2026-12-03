import type { BrowserContext, Page } from '@playwright/test';

export interface MemberCookieOptions {
  baseUrl?: string;
  httpOnly?: boolean;
}

export async function setMemberCookie(
  target: Page | BrowserContext,
  memberId: string,
  options: MemberCookieOptions = {}
): Promise<void> {
  const context = 'context' in target ? target.context() : target;
  const baseUrl = options.baseUrl || process.env.BASE_URL || 'http://127.0.0.1:3000';
  await context.addCookies([
    {
      name: 'x-family-member-id',
      value: memberId,
      url: baseUrl,
      httpOnly: options.httpOnly ?? true,
    },
  ]);
}
