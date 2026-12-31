/**
 * Standalone build config for dsh-kube: node half (store, kubeconfig merge,
 * kubectl runner, writer, routes, tools, service) plus the browser bundle
 * (the K8s page contributed into the remote shell).
 */
import { clientBundle } from '../../../shared/tsdown.client.ts'

export default clientBundle('@zlink-cloudtech/dsh-kube', ['src/index.ts'], {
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
