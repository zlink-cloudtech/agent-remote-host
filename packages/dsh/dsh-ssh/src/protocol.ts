/**
 * Wire contract between the host half (routes.ts) and the browser half
 * (client/api.ts). Pure types only — imported by both halves, bundled into
 * each, no runtime identity to share. Domain types come from ssh-core as
 * type-only re-exports, so the browser bundle never pulls engine code.
 */

export type {
  SshAuthKind,
  SshHostEntry,
  SshHostSummary,
  SshPanelHostSummary,
  SshKeyEntry,
  SshKeySummary,
  SshKeyPayload,
  ExecResult,
  ClusterResult,
  TransferProgress,
  TunnelInfo,
  RemoteDirEntry,
  TestResult,
  HostPayload,
  ImportSkipReason,
  ImportSkipBlock,
  ImportResult,
} from '@zlink-cloudtech/ssh-core/protocol'
import type { TransferProgress } from '@zlink-cloudtech/ssh-core/protocol'

/** JSON error body used by every route. */
export interface ApiErrorBody {
  error: string
}

/** WebSocket terminal protocol frames (host -> client and client -> host). */
export type TerminalServerFrame =
  /** The shell is up; `sessionId` reattaches to it after a view detach. */
  | { type: 'ready'; alias: string; sessionId: string }
  | { type: 'output'; data: string }
  | { type: 'exit'; code: number | null; error?: string }
  | {
      type: 'auth_prompt'
      name: string
      instructions: string
      prompts: Array<{ prompt: string; echo: boolean }>
    }

export type TerminalClientFrame =
  | { type: 'input'; data: string }
  | { type: 'resize'; cols: number; rows: number }
  | { type: 'auth_response'; responses: string[] }
  /** Leave the socket while the host keeps the shell alive for a reattach. */
  | { type: 'detach' }
  /** End the session outright (the view's disconnect control). */
  | { type: 'close' }

/** Route paths the client calls (shared literals). */
export const SSH_API_BASE = '/api/dsh-ssh' as const

export const SSH_API = {
  hosts: SSH_API_BASE + '/hosts',
  keys: SSH_API_BASE + '/keys',
  importSshConfig: SSH_API_BASE + '/hosts/import-ssh-config',
  test: SSH_API_BASE + '/test',
  exec: SSH_API_BASE + '/exec',
  cluster: SSH_API_BASE + '/cluster',
  upload: SSH_API_BASE + '/upload',
  download: SSH_API_BASE + '/download',
  ls: SSH_API_BASE + '/ls',
  tunnel: SSH_API_BASE + '/tunnel',
  terminal: SSH_API_BASE + '/terminal',
} as const

/** NDJSON transfer stream line shapes (upload). */
export type TransferStreamLine =
  | { type: 'progress'; progress: TransferProgress }
  | { type: 'result'; ok: boolean; transferredBytes?: number; error?: string }
