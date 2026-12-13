const COOKIE_NAME = 'x-family-member-id';

export function getFamilyMemberIdCookie(): string | undefined {
  if (typeof document === 'undefined') return undefined;

  const value = `; ${document.cookie}`;
  const parts = value.split(`; ${COOKIE_NAME}=`);
  if (parts.length === 2) return parts.pop()?.split(';').shift();
  return undefined;
}

export function setFamilyMemberIdCookie(id: string, days = 365) {
  if (typeof document === 'undefined') return;

  let expires = '';
  if (days) {
    const date = new Date();
    date.setTime(date.getTime() + days * 24 * 60 * 60 * 1000);
    expires = `; expires=${date.toUTCString()}`;
  }

  const isSecure = window.location.protocol === 'https:';
  const secureFlag = isSecure ? '; Secure' : '';

  const domain = process.env.NEXT_PUBLIC_COOKIE_DOMAIN;
  const domainFlag = domain ? `; domain=${domain}` : '';

  document.cookie = `${COOKIE_NAME}=${id}${expires}; path=/; SameSite=Lax${secureFlag}${domainFlag}`;
}

export function removeFamilyMemberIdCookie() {
  if (typeof document === 'undefined') return;
  document.cookie = `${COOKIE_NAME}=; path=/; expires=Thu, 01 Jan 1970 00:00:01 GMT; SameSite=Lax`;
}
