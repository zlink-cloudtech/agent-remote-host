# @zlink-cloudtech/kube-core

English | [中文](README.zh.md)

The kubeconfig context engine behind the [`dsh-kube`](../../dsh/dsh-kube) plugin and the
[`remote-host`](../../cli/remote-host) CLI. It registers clusters as kubeconfig paths, reads the merged
`KUBECONFIG` view through `kubectl config` only, switches `current-context` with backup, validation,
read-back and undo, and keeps one active cluster. It never contacts a cluster API and has no DSH dependency.

```ts
import { ClusterStore, KubeEngine, kubeDataPaths } from '@zlink-cloudtech/kube-core'

const dataDir = '/path/chosen/by/the/app'
const store = new ClusterStore(kubeDataPaths(dataDir).store)
const engine = new KubeEngine(store, { dataDir })
try {
  const id = store.findByName('prod')!.id
  await engine.activate(id)
  await engine.apply(id, 'staging')
} finally {
  engine.dispose()
}
```

| Export | What it does |
| --- | --- |
| `kubeDataPaths(dataDir, fileNames?)` | Resolves the store, state file and backup directories under one data directory (defaults `kube.json`, `kube.active`, `kube-backups`, `kube-profile-backups`) |
| `ClusterStore(path)` | The cluster registry: id, name, 1–8 kubeconfig paths, description and the activation record. Owner-only, atomic writes |
| `KubeEngine(store, { dataDir, … })` | `read`, `apply`, `restore`, `backupsOf`, `activate`, `deactivate`, `activationStatus`, `installHook`, `uninstallHook`, `syncProjection`, `dispose`. Options: `kubectlPath`, `commandTimeoutMs`, `backupKeep`, `fileNames`, `exportToHost` (default `false`), `shellProfilePath` |
| `KubeError` | Errors carry a stable `code` such as `E_STALE_FILE` or `E_CLUSTER_NOT_ACTIVE` |
| `@zlink-cloudtech/kube-core/protocol` | Type-only shapes for browser bundles |

## Guarantees

- A switch edits only the top-level `current-context` line of the first existing merged file: idempotence
  check, snapshot check, target check, 0600 backup, textual replacement, kubectl validation of a staged
  file, atomic rename and a read-back that restores the backup on mismatch.
- Only an effective activation can be switched. Activation writes the state file; it changes `process.env`
  only with `exportToHost: true` and never writes shell startup files (the hook is a separate explicit call).
- Kubeconfig contents, tokens and certificates are never stored or returned; errors may include kubectl
  stderr but never file contents.

## License

MIT
