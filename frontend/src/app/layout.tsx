import type { Metadata } from 'next';
import './globals.css';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: 'AgentSphere — AI agents, knowledge & workflows',
  description: 'Multi-tenant AI agent, knowledge & workflow automation platform',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen text-[14px]">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
