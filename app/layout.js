import './globals.css';
import SecurityGuard from '@/components/SecurityGuard';
import IdmGuardian from '@/components/IdmGuardian';
import AdBlockGuard from '@/components/AdBlockGuard';

export const metadata = {
  metadataBase: new URL('https://fapzora.com'),
  title: 'FapZora — Adult Site | Free HD & Viral Videos',
  description: 'FapZora — Premium Adult Entertainment & Viral Videos. Free HD streaming, fast playback, exclusive VIP library.',
  robots: 'index, follow',
  keywords: 'fapzora, fapzora.com, viral videos, adult entertainment, hd videos, exclusive vip videos',
  openGraph: {
    title: 'FapZora — Adult Site | Free HD & Viral Videos',
    description: 'Watch free trending viral clips, popular spicy videos and exclusive HD streams on FapZora.',
    type: 'website',
    siteName: 'FapZora',
    url: 'https://fapzora.com',
    images: [{ url: '/fapzora-logo.jpg', width: 1024, height: 576, alt: 'FapZora' }],
  },
};

// Proper mobile viewport — prevents the "zoomed out" / tiny text issue on phones
export const viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
        <meta name="6a97888e-site-verification" content="72ace07c25921e0dc4168494044c330b" />
      </head>
      <body>
        <SecurityGuard />
        <IdmGuardian />
        <AdBlockGuard />
        {children}
      </body>
    </html>
  );
}
