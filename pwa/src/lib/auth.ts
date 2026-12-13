'use server';

import { cookies } from 'next/headers';
import { generateSecretToken, validateSecretToken } from './auth-utils';

export async function validateHearthSecret(token: string): Promise<boolean> {
  const secret = process.env.HEARTH_SECRET;
  if (!secret || !token) return false;
  return validateSecretToken(token, secret);
}

export async function setHearthCookie(token: string): Promise<void> {
  const isTest = process.env.NEXT_PUBLIC_ENVIRONMENT === 'test';
  const domain = process.env.NEXT_PUBLIC_COOKIE_DOMAIN;
  const maxAge = 60 * 60 * 24 * 365;

  const isSecure =
    process.env.NODE_ENV === 'production' && !isTest && !domain?.includes('localhost');

  (await cookies()).set('h_access', token, {
    maxAge,
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecure,
    path: '/',
    ...(domain ? { domain } : {}),
  });
}

export async function authenticateWithPassphrase(
  passphrase: string
): Promise<{ success: boolean; token?: string }> {
  const secret = process.env.HEARTH_SECRET;
  if (!secret) return { success: false };

  if (passphrase.trim() === secret.trim()) {
    const token = await generateSecretToken(secret);
    return { success: true, token };
  }

  return { success: false };
}

export async function getInviteLink(baseUrl: string, memberId: string): Promise<string> {
  const secret = process.env.HEARTH_SECRET;
  if (!secret) return '';
  const token = await generateSecretToken(secret);
  return `${baseUrl}/invite?secret=${encodeURIComponent(token)}&memberId=${encodeURIComponent(memberId)}`;
}

export async function getVotingLink(baseUrl: string): Promise<string> {
  const secret = process.env.HEARTH_SECRET;
  if (!secret) return '';
  const token = await generateSecretToken(secret);
  return `${baseUrl}/invite?secret=${encodeURIComponent(token)}&redirect=${encodeURIComponent('/discovery')}`;
}

export async function setFamilyMemberCookie(id: string): Promise<void> {
  const isTest = process.env.NEXT_PUBLIC_ENVIRONMENT === 'test';
  const domain = process.env.NEXT_PUBLIC_COOKIE_DOMAIN;
  const maxAge = 60 * 60 * 24 * 365;

  const isSecure =
    process.env.NODE_ENV === 'production' && !isTest && !domain?.includes('localhost');

  (await cookies()).set('x-family-member-id', id, {
    maxAge,
    httpOnly: true,
    sameSite: 'lax',
    secure: isSecure,
    path: '/',
    ...(domain ? { domain } : {}),
  });
}

export async function clearFamilyMemberCookie(): Promise<void> {
  (await cookies()).delete('x-family-member-id');
}
