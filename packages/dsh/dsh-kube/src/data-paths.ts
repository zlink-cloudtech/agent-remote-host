/**
 * Where the DSH plugin keeps kube-core's files: under `$DSH_HOME` with the
 * historical names (`dsh-kube.json`, `dsh-kube.active`, `kube-backups/`,
 * `kube-profile-backups/`), so upgrades read the same data and the installed
 * shell hook keeps reading the same state file.
 */

import { kubeDataPaths, type KubeDataFileNames, type KubeDataPaths } from '@zlink-cloudtech/kube-core'
import { dshHome } from './dsh-home.ts'

/** File names the plugin has always used under DSH_HOME. */
export const DSH_KUBE_FILE_NAMES: Required<KubeDataFileNames> = {
  store: 'dsh-kube.json',
  stateFile: 'dsh-kube.active',
  backups: 'kube-backups',
  profileBackups: 'kube-profile-backups',
}

/** Every plugin data location, resolved against the live DSH_HOME. */
export function dshKubeDataPaths(): KubeDataPaths {
  return kubeDataPaths(dshHome(), DSH_KUBE_FILE_NAMES)
}
