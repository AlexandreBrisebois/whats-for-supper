import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: "What's For Supper",
  referrer: 'no-referrer',
};

export default function HostingLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
