export const runtime = 'edge';

import { NextResponse } from 'next/server';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * POST /api/hwasi/send-key-email
 * Secure webhook/API called by ForCloud checkout after generating a VIP Access Key.
 * Sends the VIP key via Resend from @fapzora.com so customers receive emails from our brand domain.
 */
export async function POST(req) {
  const expectedSecret = process.env.INTERNAL_EMAIL_SECRET;
  const providedSecret = req.headers.get('x-internal-secret') || '';

  if (!expectedSecret) {
    return NextResponse.json(
      { ok: false, error: 'INTERNAL_EMAIL_SECRET is not configured on FapZora.' },
      { status: 503 }
    );
  }

  if (providedSecret !== expectedSecret) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  const resendApiKey = process.env.RESEND_API_KEY;
  if (!resendApiKey) {
    return NextResponse.json(
      { ok: false, error: 'RESEND_API_KEY is not configured on FapZora.' },
      { status: 503 }
    );
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const to = String(body?.to || '').trim();
  const key = String(body?.key || '').trim().toUpperCase();
  const planName = escapeHtml(body?.planName || 'VIP Premium');
  const days = Number(body?.days) || 7;
  const priceINR = Number(body?.priceINR) || 0;

  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return NextResponse.json({ ok: false, error: 'Valid recipient email required' }, { status: 400 });
  }
  if (!key) {
    return NextResponse.json({ ok: false, error: 'Access key required' }, { status: 400 });
  }

  const fromEmail = process.env.RESEND_FROM_EMAIL || 'FapZora VIP <vip@fapzora.com>';
  const safeKey = escapeHtml(key);

  const html = `
    <div style="background:#060010;color:#f8fafc;font-family:Inter,system-ui,sans-serif;padding:32px 16px;">
      <div style="max-width:520px;margin:0 auto;background:#120524;border:1px solid rgba(250,204,21,0.3);border-radius:18px;padding:28px;">
        <div style="font-size:22px;font-weight:900;margin-bottom:14px;">
          <span style="background:#facc15;color:#000;padding:2px 8px;border-radius:6px;">Fap</span><span style="color:#fff;">Zora</span>
          <span style="font-size:11px;color:#f472b6;margin-left:8px;letter-spacing:1px;">VIP ACCESS</span>
        </div>
        <h1 style="font-size:20px;margin:0 0 10px;color:#fff;">Your VIP Access Key is Ready!</h1>
        <p style="font-size:14px;color:#cbd5e1;line-height:1.6;margin:0 0 18px;">
          Thank you for purchasing <strong>${planName}</strong> (${days} days${priceINR ? ` · ₹${priceINR}` : ''}). Copy your key below and redeem it inside your FapZora account:
        </p>
        <div style="background:#060010;border:1px dashed #facc15;border-radius:12px;padding:16px;text-align:center;margin-bottom:20px;">
          <div style="font-size:11px;color:#94a3b8;text-transform:uppercase;letter-spacing:1.2px;margin-bottom:6px;">Your VIP Key</div>
          <div style="font-size:24px;font-weight:900;letter-spacing:2px;color:#facc15;font-family:monospace;">${safeKey}</div>
        </div>
        <a href="https://fapzora.com/premium" style="display:block;text-align:center;background:linear-gradient(135deg,#ec4899,#8b5cf6);color:#fff;text-decoration:none;font-weight:800;font-size:15px;padding:13px 20px;border-radius:12px;">
          Activate Key on FapZora →
        </a>
        <p style="font-size:12px;color:#64748b;margin:18px 0 0;line-height:1.5;">
          Need help? Visit <a href="https://fapzora.com/support" style="color:#f472b6;">fapzora.com/support</a>.
        </p>
      </div>
    </div>
  `;

  try {
    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [to],
        subject: `🔑 Your FapZora ${planName} Key (${key})`,
        html,
      }),
    });

    const resendData = await resendRes.json().catch(() => ({}));
    if (!resendRes.ok) {
      return NextResponse.json(
        { ok: false, error: resendData?.message || 'Resend API failed', details: resendData },
        { status: resendRes.status }
      );
    }

    return NextResponse.json({ ok: true, id: resendData.id });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err?.message || 'Failed to call Resend' }, { status: 500 });
  }
}
