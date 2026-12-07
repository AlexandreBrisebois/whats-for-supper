import { SettingsPageContent } from './SettingsPageContent';

export { SettingsPageContent } from './SettingsPageContent';

interface BuildVersionEnvironment {
  WFS_VERSION?: string;
  TAG?: string;
  NEXT_PUBLIC_APP_VERSION?: string;
}

export function getBuildVersion(environment: BuildVersionEnvironment): string | undefined {
  return (
    environment.WFS_VERSION?.trim() ||
    environment.TAG?.trim() ||
    environment.NEXT_PUBLIC_APP_VERSION?.trim() ||
    undefined
  );
}

export default function SettingsPage() {
  const buildVersion = getBuildVersion({
    WFS_VERSION: process.env.WFS_VERSION,
    TAG: process.env.TAG,
    NEXT_PUBLIC_APP_VERSION: process.env.NEXT_PUBLIC_APP_VERSION,
  });

  return <SettingsPageContent buildVersion={buildVersion} />;
}
