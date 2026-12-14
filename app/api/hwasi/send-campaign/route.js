export const runtime = 'edge';

import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth';
import { redis, KEYS, getRegUsers } from '@/lib/redis';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function getAudienceLists() {
  const [regUsers, premHash] = await Promise.all([
    getRegUsers().catch(() => []),
    redis.hgetall(KEYS.PREMIUM).catch(() => ({})),
  ]);
  const now = Date.now();
  const expiredVipEmails = [];
  const freeWithEmail = [];
  const seenExpired = new Set();
  const seenFree = new Set();

  for (const u of regUsers || []) {
    const email = String(u?.email || '').trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;

    const rawSub = premHash ? premHash[String(u.id)] : null;
    let sub = null;
    if (rawSub) {
      try { sub = typeof rawSub === 'string' ? JSON.parse(rawSub) : rawSub; } catch {}
    }

    const isActive = sub?.expiresAt && new Date(sub.expiresAt).getTime() > now;
    if (isActive) continue;

    if (sub && sub.expiresAt && !seenExpired.has(email.toLowerCase())) {
      seenExpired.add(email.toLowerCase());
      expiredVipEmails.push({ email, username: u.username, lastPlan: sub.plan || 'VIP' });
    } else if (!sub && !seenFree.has(email.toLowerCase())) {
      seenFree.add(email.toLowerCase());
      freeWithEmail.push({ email, username: u.username });
    }
  }

  return { expiredVipEmails, freeWithEmail };
}

export async function GET() {
  const { error, status } = await requireAuth(['admin']);
  if (error) return NextResponse.json({ error }, { status });

  const { expiredVipEmails, freeWithEmail } = await getAudienceLists();
  return NextResponse.json({
    ok: true,
    configured: Boolean(process.env.RESEND_API_KEY),
    expiredCount: expiredVipEmails.length,
    freeEmailCount: freeWithEmail.length,
  });
}

export async function POST(req) {
  const { error, status } = await requireAuth(['admin']);
  if (error) return NextResponse.json({ error }, { status });

  const resendApiKey = process.env.RESEND_API_KEY;
  if (!resendApiKey) {
    return NextResponse.json(
      { ok: false, error: 'RESEND_API_KEY is not configured in Cloudflare / .env.local environment.' },
      { status: 503 }
    );
  }

  let body = {};
  try { body = await req.json(); } catch {}

  const target = body.target || 'test';
  const testEmail = String(body.testEmail || '').trim();
  const isDummyKey = target === 'test_key';
  const dummyKey = String(body.dummyKey || 'FC-TEST-7777').trim().toUpperCase();
  const subject = isDummyKey
    ? `🔑 Your FapZora Trial Pass Key (${dummyKey})`
    : String(body.subject || '🔥 Fresh VIP Drops on FapZora — Unlock Again From ₹59').trim();
  const message = String(
    body.message ||
    'New exclusive viral & uncensored HD clips just dropped in our 60% VIP collection! Come back today with the ₹59 7-Day Trial Pass — zero ads, 1080p Full HD, and offline downloads.'
  ).trim();

  let recipients = [];
  if (target === 'test' || target === 'test_key') {
    if (!testEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(testEmail)) {
      return NextResponse.json({ ok: false, error: 'Enter a valid test email address.' }, { status: 400 });
    }
    recipients = [{ email: testEmail, username: 'Member' }];
  } else {
    const { expiredVipEmails, freeWithEmail } = await getAudienceLists();
    recipients = target === 'expired_vip' ? expiredVipEmails : [...expiredVipEmails, ...freeWithEmail];
  }

  if (recipients.length === 0) {
    return NextResponse.json({ ok: false, error: 'No matching users with valid email addresses found.' }, { status: 400 });
  }

  // Cap per invocation to respect Cloudflare Worker CPU/subrequest budgets safely
  const batch = recipients.slice(0, 25);
  const fromEmail = process.env.RESEND_FROM_EMAIL || 'FapZora VIP <vip@fapzora.com>';
  const safeMsg = escapeHtml(message).replace(/\n/g, '<br />');

  let sent = 0;
  let failed = 0;
  let lastError = '';

  for (const r of batch) {
    const safeName = escapeHtml(r.username || 'Member');
    const html = isDummyKey
      ? `
        <div style="background:#060010;color:#f8fafc;font-family:Inter,system-ui,sans-serif;padding:32px 16px;">
          <div style="max-width:520px;margin:0 auto;background:#120524;border:1px solid rgba(250,204,21,0.3);border-radius:18px;padding:28px;">
            <div style="font-size:22px;font-weight:900;margin-bottom:14px;">
              <span style="background:#facc15;color:#000;padding:2px 8px;border-radius:6px;">Fap</span><span style="color:#fff;">Zora</span>
              <span style="font-size:11px;color:#f472b6;margin-left:8px;letter-spacing:1px;">VIP ACCESS TEST</span>
            </div>
            <h1 style="font-size:20px;margin:0 0 10px;color:#fff;">Your VIP Access Key is Ready!</h1>
            <p style="font-size:14px;color:#cbd5e1;line-height:1.6;margin:0 0 18px;">
              Here is your test delivery for <strong>Trial Pass</strong> (7 days · ₹59). Copy the key below and redeem it on FapZora:
            </p>
            <div style="background:#060010;border:1px dashed #facc15;border-radius:12px;padding:16px;text-align:center;margin-bottom:20px;">
              <div style="font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:1.2px;margin-bottom:6px;">Your VIP Key</div>
              <div style="font-size:24px;font-weight:900;letter-spacing:2px;color:#facc15;font-family:monospace;">${escapeHtml(dummyKey)}</div>
            </div>
            <a href="https://fapzora.com/premium" style="display:block;text-align:center;background:linear-gradient(135deg,#ec4899,#8b5cf6);color:#fff;text-decoration:none;font-weight:800;font-size:15px;padding:13px 20px;border-radius:12px;">
              Activate Key on FapZora →
            </a>
          </div>
        </div>
      `
      : `
      <div style="background:#060010;color:#f8fafc;font-family:Inter,system-ui,sans-serif;padding:32px 16px;">
        <div style="max-width:520px;margin:0 auto;background:#120524;border:1px solid rgba(250,204,21,0.3);border-radius:18px;padding:28px;">
          <div style="font-size:22px;font-weight:900;margin-bottom:14px;">
            <span style="background:#facc15;color:#000;padding:2px 8px;border-radius:6px;">Fap</span><span style="color:#fff;">Zora</span>
            <span style="font-size:11px;color:#f472b6;margin-left:8px;letter-spacing:1px;">VIP DROPS</span>
          </div>
          <h1 style="font-size:20px;margin:0 0 10px;color:#fff;">Hey ${safeName}, miss the VIP heat?</h1>
          <p style="font-size:14px;color:#cbd5e1;line-height:1.65;margin:0 0 20px;">${safeMsg}</p>
          <a href="https://fapzora.com/premium" style="display:block;text-align:center;background:linear-gradient(135deg,#ec4899,#8b5cf6);color:#fff;text-decoration:none;font-weight:800;font-size:15px;padding:13px 20px;border-radius:12px;">
            🔥 Unlock 7-Day VIP Trial (₹59) →
          </a>
          <p style="font-size:12px;color:#64748b;margin:18px 0 0;line-height:1.5;">
            Browse latest previews anytime at <a href="https://fapzora.com/gallery" style="color:#f472b6;">fapzora.com</a>.
          </p>
        </div>
      </div>
    `;

    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from: fromEmail, to: [r.email], subject, html }),
      });
      if (res.ok) sent++;
      else {
        failed++;
        const errData = await res.json().catch(() => ({}));
        lastError = errData?.message || `HTTP ${res.status}`;
      }
    } catch (e) {
      failed++;
      lastError = e?.message || 'Network error';
    }
  }

  return NextResponse.json({
    ok: sent > 0,
    sent,
    failed,
    totalEligible: recipients.length,
    error: sent === 0 ? (lastError || 'Failed to send campaign emails') : undefined,
  });
}
