/**
 * Standalone build config for the remote shell: the repo's shared client
 * bundle preset emits the no-op node half (lib/index.js) and the browser
 * bundle (lib/client.js) from src/client/index.ts.
 */
import { clientBundle } from '../../../shared/tsdown.client.ts'

export default clientBundle('@zlink-cloudtech/dsh-remote-panel', ['src/index.ts'], {
  libExternal: [
    '@deepseek-ai/dsh-client-locale',
    '@deepseek-ai/dsh-client-ui-slots',
    '@deepseek-ai/dsh-host-webserver',
    '@deepseek-ai/dsh-llm',
    '@deepseek-ai/dsh-settings',
    '@deepseek-ai/dsh-system-prompt',
    '@deepseek-ai/dsh-tools',
  ],
})
