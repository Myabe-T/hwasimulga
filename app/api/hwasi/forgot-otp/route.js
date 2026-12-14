export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { getRegUsers, saveRegUsers, getPendingUsers, redis } from '@/lib/redis';
import { verifyTurnstileToken } from '@/lib/turnstile';

async function hashPassword(password) {
  const data = new TextEncoder().encode(password + 'hwasi_salt_2024');
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function generateOtp() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

function validateNewPassword(pass) {
  if (!pass || pass.length < 6) return 'Password must be at least 6 characters';
  if (!/[a-z]/.test(pass)) return 'Password must contain at least 1 lowercase letter (a-z)';
  if (!/[A-Z]/.test(pass)) return 'Password must contain at least 1 capital letter (A-Z)';
  if (!/\d/.test(pass)) return 'Password must contain at least 1 number (0-9)';
  if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?~`]/.test(pass)) return 'Password must contain at least 1 symbol (!@#$%^&*...)';
  return null;
}

/**
 * POST /api/hwasi/forgot-otp
 * Resend Email 6-digit OTP password reset (Edge Runtime, zero Firebase dependency).
 * - { action: 'send', email, turnstileToken }
 * - { action: 'verify-reset', email, otp, newPassword }
 */
export async function POST(req) {
  let body = {};
  try { body = await req.json(); } catch {}

  const action = String(body.action || 'send').toLowerCase();
  const email = String(body.email || '').toLowerCase().trim();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 });
  }

  if (action === 'send') {
    const clientIp = (req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for') || '').split(',')[0].trim();
    const tsCheck = await verifyTurnstileToken(body.turnstileToken, clientIp);
    if (!tsCheck.ok) {
      return NextResponse.json({ error: tsCheck.error || 'Bot verification failed.' }, { status: 400 });
    }

    const cooldownKey = `hwasi:otp_cd:${email}`;
    const inCd = await redis.get(cooldownKey).catch(() => null);
    if (inCd) {
      return NextResponse.json({ error: 'Please wait 45 seconds before requesting another OTP.' }, { status: 429 });
    }

    const [regUsers, pendingUsers] = await Promise.all([getRegUsers(), getPendingUsers()]);
    const userExists = regUsers.some(u => (u.email || '').toLowerCase() === email);
    if (!userExists) {
      const isPending = pendingUsers.some(u => (u.email || '').toLowerCase() === email);
      return NextResponse.json({
        error: isPending
          ? 'Your account is still pending admin approval.'
          : 'No registered account found with this email address.',
      }, { status: 404 });
    }

    const resendApiKey = process.env.RESEND_API_KEY;
    if (!resendApiKey) {
      return NextResponse.json({ error: 'Email delivery service is not configured yet.' }, { status: 503 });
    }

    const otp = generateOtp();
    await Promise.all([
      redis.set(`hwasi:reset_otp:${email}`, JSON.stringify({ code: otp, attempts: 0 }), { ex: 600 }),
      redis.set(cooldownKey, '1', { ex: 45 }),
    ]);

    const fromEmail = process.env.RESEND_FROM_EMAIL || 'FapZora Support <vip@fapzora.com>';
    const html = `
      <div style="background:#060010;color:#f8fafc;font-family:Inter,system-ui,sans-serif;padding:28px 16px;">
        <div style="max-width:480px;margin:0 auto;background:#120524;border:1px solid rgba(236,72,153,0.35);border-radius:16px;padding:26px;">
          <div style="font-size:20px;font-weight:900;margin-bottom:12px;">
            <span style="background:#facc15;color:#000;padding:2px 8px;border-radius:6px;">Fap</span><span style="color:#fff;">Zora</span>
          </div>
          <h2 style="margin:0 0 8px;font-size:18px;color:#fff;">Password Reset Code</h2>
          <p style="font-size:13.5px;color:#cbd5e1;line-height:1.6;margin:0 0 18px;">
            Use this 6-digit verification code to reset your FapZora password. It expires in <strong>10 minutes</strong>:
          </p>
          <div style="background:#060010;border:1px dashed #ec4899;border-radius:12px;padding:16px;text-align:center;margin-bottom:16px;">
            <div style="font-size:30px;font-weight:900;letter-spacing:6px;color:#facc15;font-family:monospace;">${otp}</div>
          </div>
          <p style="font-size:12px;color:#94a3b8;margin:0;">If you didn&apos;t request this code, safely ignore this email.</p>
        </div>
      </div>
    `;

    const mailRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [email],
        subject: `${otp} is your FapZora password reset OTP`,
        html,
      }),
    });

    if (!mailRes.ok) {
      return NextResponse.json({ error: 'Failed to send OTP email. Please try again.' }, { status: 502 });
    }

    return NextResponse.json({ ok: true, message: `6-digit OTP sent to ${email}` });
  }

  if (action === 'verify-reset') {
    const otp = String(body.otp || '').replace(/\s+/g, '');
    const newPassword = String(body.newPassword || '');
    if (!/^\d{6}$/.test(otp)) {
      return NextResponse.json({ error: 'Enter the valid 6-digit OTP code.' }, { status: 400 });
    }
    const pErr = validateNewPassword(newPassword);
    if (pErr) return NextResponse.json({ error: pErr }, { status: 400 });

    const otpKey = `hwasi:reset_otp:${email}`;
    const raw = await redis.get(otpKey).catch(() => null);
    if (!raw) {
      return NextResponse.json({ error: 'OTP expired or invalid. Please request a new code.' }, { status: 400 });
    }
    const stored = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if ((stored.attempts || 0) >= 5) {
      await redis.del(otpKey).catch(() => {});
      return NextResponse.json({ error: 'Too many wrong attempts. Please request a new OTP.' }, { status: 429 });
    }
    if (String(stored.code) !== otp) {
      await redis.set(otpKey, JSON.stringify({ code: stored.code, attempts: (stored.attempts || 0) + 1 }), { ex: 600 }).catch(() => {});
      return NextResponse.json({ error: 'Incorrect OTP code. Check your email and try again.' }, { status: 400 });
    }

    const regUsers = await getRegUsers();
    const idx = regUsers.findIndex(u => (u.email || '').toLowerCase() === email);
    if (idx === -1) {
      return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
    }

    regUsers[idx].password = newPassword;
    regUsers[idx].passwordHash = await hashPassword(newPassword);
    regUsers[idx].emailVerified = true;
    regUsers[idx].updatedAt = new Date().toISOString();
    await saveRegUsers(regUsers);
    await redis.del(otpKey).catch(() => {});

    return NextResponse.json({ ok: true, message: 'Password updated successfully!' });
  }

  return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
}
