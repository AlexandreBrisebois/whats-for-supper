import { welcomeConfig } from './helpers/welcome-config';
import { WELCOME_SECRETS } from './helpers/welcome-secrets';

export default welcomeConfig({
  name: 'welcome-beta',
  server: 'dev',
  demoMode: false,
  secret: WELCOME_SECRETS.beta,
  use: process.env.CI ? { screenshot: 'off', trace: 'off' } : {},
});
