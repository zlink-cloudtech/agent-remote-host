/**
 * Where the DSH plugin keeps its host store: `$DSH_HOME/dsh-ssh.json`
 * (defaulting to `~/.dsh`). ssh-core never picks a location itself.
 */

import { join } from 'node:path'
import { dshHome } from './dsh-home.ts'

/** File name of the plugin host store inside DSH_HOME. */
export const STORE_FILE_NAME = 'dsh-ssh.json'

/** Store file location: $DSH_HOME/dsh-ssh.json (defaults to ~/.dsh). */
export function storePath(): string {
  return join(dshHome(), STORE_FILE_NAME)
}
