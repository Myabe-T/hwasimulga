'use client';
import { useState } from 'react';
import styles from '../login/login.module.css';
import TurnstileWidget from '@/components/TurnstileWidget';

export default function ForgotPasswordPage() {
  const [step, setStep] = useState(1); // 1=email, 2=otp+newpass, 3=done
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileRequired, setTurnstileRequired] = useState(false);
  const [turnstileResetKey, setTurnstileResetKey] = useState(0);

  async function handleSendOtp(e) {
    e.preventDefault();
    setErr('');
    setInfo('');
    if (turnstileRequired && !turnstileToken) {
      setErr('Please complete the Cloudflare verification check first.');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/hwasi/forgot-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'send', email: email.trim().toLowerCase(), turnstileToken }),
      });
      const d = await res.json();
      if (!res.ok || !d.ok) {
        setTurnstileResetKey(k => k + 1);
        setErr(d.error || 'Could not send OTP.');
        return;
      }
      setInfo(`6-digit OTP sent to ${email.trim().toLowerCase()} (check inbox & spam).`);
      setStep(2);
    } catch {
      setErr('Network error sending OTP. Please retry.');
    } finally {
      setLoading(false);
    }
  }

  async function handleResetWithOtp(e) {
    e.preventDefault();
    setErr('');
    if (newPassword !== confirmPass) {
      setErr('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/hwasi/forgot-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'verify-reset',
          email: email.trim().toLowerCase(),
          otp: otp.trim(),
          newPassword,
        }),
      });
      const d = await res.json();
      if (!res.ok || !d.ok) {
        setErr(d.error || 'Failed to verify OTP.');
        return;
      }
      setStep(3);
    } catch {
      setErr('Network error resetting password. Please retry.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className={styles.main}>
      <div className={styles.orb1} /><div className={styles.orb2} /><div className={styles.orb3} />
      <div className={styles.cardWrap}>
        <div className={styles.card}>
          <div className={styles.logo}>
            <div className={styles.logoIcon}>
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
              </svg>
            </div>
            <span className={styles.logoText}>FapZora</span>
          </div>

          {step === 1 && (
            <>
              <h1 className={styles.heading}>Reset Password (OTP)</h1>
              <p className={styles.sub}>Enter your email — we will send a 6-digit OTP via FapZora Mail</p>
              <form onSubmit={handleSendOtp} className={styles.form}>
                <div className={styles.field}>
                  <label className={styles.label}>Registered Email Address</label>
                  <div className={styles.inputWrap}>
                    <svg className={styles.inputIcon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/>
                    </svg>
                    <input
                      className={`input ${styles.input}`}
                      type="email"
                      placeholder="you@gmail.com"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <TurnstileWidget
                  onTokenChange={setTurnstileToken}
                  onStatusChange={setTurnstileRequired}
                  resetKey={turnstileResetKey}
                />

                {err && <div className={styles.error}>{err}</div>}
                <button type="submit" className={styles.submitBtn} disabled={loading || (turnstileRequired && !turnstileToken)}>
                  {loading ? 'Sending OTP…' : '✉️ Send 6-Digit OTP'}
                </button>
              </form>
            </>
          )}

          {step === 2 && (
            <>
              <h1 className={styles.heading}>Enter OTP Code</h1>
              <p className={styles.sub}>{info || `Enter the 6-digit code sent to ${email}`}</p>
              <form onSubmit={handleResetWithOtp} className={styles.form}>
                <div className={styles.field}>
                  <label className={styles.label}>6-Digit OTP Code</label>
                  <input
                    className={`input ${styles.input}`}
                    style={{ textAlign: 'center', fontSize: 20, letterSpacing: 6, fontWeight: 900, paddingLeft: 14 }}
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="123456"
                    value={otp}
                    onChange={e => setOtp(e.target.value.replace(/[^\d]/g, ''))}
                    required
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>New Password (6+ chars, A-Z, a-z, 0-9, symbol)</label>
                  <div className={styles.inputWrap}>
                    <input
                      className={`input ${styles.input}`}
                      style={{ paddingLeft: 14 }}
                      type={showPass ? 'text' : 'password'}
                      placeholder="New strong password"
                      value={newPassword}
                      onChange={e => setNewPassword(e.target.value)}
                      required
                    />
                    <button type="button" className={styles.eyeBtn} onClick={() => setShowPass(!showPass)}>
                      {showPass ? '🙈' : '👁️'}
                    </button>
                  </div>
                </div>
                <div className={styles.field}>
                  <label className={styles.label}>Confirm New Password</label>
                  <input
                    className={`input ${styles.input}`}
                    style={{ paddingLeft: 14 }}
                    type={showPass ? 'text' : 'password'}
                    placeholder="Confirm new password"
                    value={confirmPass}
                    onChange={e => setConfirmPass(e.target.value)}
                    required
                  />
                </div>
                {err && <div className={styles.error}>{err}</div>}
                <button type="submit" className={styles.submitBtn} disabled={loading}>
                  {loading ? 'Updating Password…' : '🔐 Verify OTP & Reset Password'}
                </button>
                <button
                  type="button"
                  onClick={() => { setStep(1); setErr(''); }}
                  style={{ marginTop: 10, background: 'none', border: 'none', color: 'rgba(255,255,255,.5)', fontSize: 12.5, cursor: 'pointer', width: '100%' }}
                >
                  ← Change email or resend OTP
                </button>
              </form>
            </>
          )}

          {step === 3 && (
            <div style={{ textAlign: 'center', padding: '20px 0' }}>
              <div style={{ fontSize: 52, marginBottom: 12 }}>✅</div>
              <h2 style={{ fontSize: 20, fontWeight: 800, color: '#fff', marginBottom: 8 }}>Password Updated!</h2>
              <p style={{ fontSize: 13.5, color: 'rgba(255,255,255,.65)', marginBottom: 20 }}>
                Your password has been reset. You can now sign in immediately.
              </p>
              <a href="/login?reset=1" style={{ display: 'inline-block', background: 'linear-gradient(135deg,#ec4899,#8b5cf6)', color: '#fff', padding: '12px 28px', borderRadius: 12, textDecoration: 'none', fontWeight: 800, fontSize: 14 }}>
                Sign In Now →
              </a>
            </div>
          )}

          <div style={{ textAlign: 'center', marginTop: 16 }}>
            <a href="/login" style={{ fontSize: 13, color: '#a78bfa', textDecoration: 'none' }}>← Back to Login</a>
          </div>
        </div>
      </div>
    </main>
  );
}
