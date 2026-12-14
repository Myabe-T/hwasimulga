'use client';
export const runtime = 'edge';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function AuthActionRedirect() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/forgot-password');
  }, [router]);
  return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#0e0713', color: '#fff' }}>
      <p style={{ fontSize: 14, color: 'rgba(255,255,255,.7)' }}>Redirecting to FapZora OTP reset…</p>
    </div>
  );
}
