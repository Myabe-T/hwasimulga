import { NextResponse } from 'next/server';

const CANONICAL_HOST = 'fapzora.com';
const REDIRECT_HOSTS = new Set([
  'desihawas.pages.dev',
  'www.desihawas.pages.dev',
  'www.fapzora.com',
]);

export function middleware(request) {
  const hostHeader = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '').toLowerCase();
  const hostname = hostHeader.split(':')[0];

  if (REDIRECT_HOSTS.has(hostname)) {
    const target = new URL(request.url);
    target.protocol = 'https:';
    target.hostname = CANONICAL_HOST;
    target.port = '';
    return NextResponse.redirect(target, 301);
  }

  return NextResponse.next();
}

export const config = {
  matcher: '/:path*',
};
