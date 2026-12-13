import { welcomeConfig } from './helpers/welcome-config';
import { WELCOME_SECRETS } from './helpers/welcome-secrets';

export default welcomeConfig({
  name: 'welcome-demo',
  server: process.env.CI ? 'start' : 'dev',
  demoMode: true,
  secret: WELCOME_SECRETS.demo,
});
