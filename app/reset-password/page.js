'use client';
export const runtime = 'edge';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function ResetPasswordPage() {
  const router = useRouter();
  useEffect(() => {
    router.replace('/forgot-password');
  }, [router]);
  return <div style={{ minHeight: '100vh', background: '#0e0713' }} />;
}
