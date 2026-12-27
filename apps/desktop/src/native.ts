/**
 * The Rust side, as the window sees it.
 *
 * Everything here crosses to the application's own process: files go through
 * the operating system's dialogs, the OpenRouter key lives in the Keychain or
 * the Credential Manager, and the model is reached from Rust rather than from
 * this page. The chemistry does not cross -- it stays here, the same code the
 * website runs.
 */
import { invoke } from '@tauri-apps/api/core';
import { Channel } from '@tauri-apps/api/core';
import { reasonOf } from '@hexsketch/web/reason';

export interface NativeDocument { path: string; name: string; text: string | null; bytes: string | null }
export interface Recent { path: string; name: string }
export interface WindowState { width: number; height: number; x: number | null; y: number | null; maximised: boolean }

/** A failure from the Rust side, with why it matters. */
export interface Failed { message: string; signsOut: boolean; cancelled: boolean }

export const isFailed = (err: unknown): err is Failed =>
  typeof err === 'object' && err !== null && 'message' in err && 'signsOut' in err;

/** The message of whatever went wrong, from Rust or from here. */
export const reason = (err: unknown): string =>
  isFailed(err) ? err.message : reasonOf(err);

// ----------------------------------------------------------------- account

export interface AccountStatus { signedIn: boolean; email: string | null; why: string | null }
export interface AccountDetails { name: string; institution: string; role: string; news: boolean }

/** Whether HexSketch may be used now. Asks nobody but this computer. */
export const accountStatus = () => invoke<AccountStatus>('account_status');
/** The same, once hexsketch.com has been asked; without a connection, as it was. */
export const accountRenew = () => invoke<AccountStatus>('account_renew');
export const accountCode = (email: string) => invoke<void>('account_code', { email });
/** A ticket to make an account with if the address is new; null if that signed in. */
export const accountVerify = (email: string, code: string) => invoke<string | null>('account_verify', { email, code });
export const accountCreate = (ticket: string, details: AccountDetails) => invoke<void>('account_create', { ticket, details });
/** Sign in from hexsketch.com in the user's own browser; false if nothing came back. */
export const accountBrowser = () => invoke<boolean>('account_browser');
/** What this computer calls its user. */
export const accountUser = () => invoke<string | null>('account_user');
export const showMenu = (shown: boolean) => invoke<void>('show_menu', { shown }).catch(() => {});
export const accountSignOut = () => invoke<void>('account_sign_out');

// ------------------------------------------------------------------- files

export const openDialog = () => invoke<NativeDocument | null>('open_dialog');
export const openPath = (path: string) => invoke<NativeDocument>('open_file', { path });
export const saveDialog = (name: string, kind: string, contents: { text?: string; bytes?: string }) =>
  invoke<string | null>('save_dialog', { name, kind, contents });
export const saveOpenFile = (contents: { text?: string; bytes?: string }) =>
  invoke<string | null>('save_open_file', { contents });
export const openFilePath = () => invoke<string | null>('open_file_path');
/** This file is the document now: Save writes over it and Open Recent offers it. */
export const adoptFile = (path: string) => invoke<void>('adopt_file', { path });
/** The paper the next print starts out on, in points. */
export const setPaper = (width: number, height: number) => invoke<void>('set_paper', { width, height });
export const closeFile = () => invoke<void>('close_file');
/** A file the operating system handed over, if one is waiting. Taking it clears it. */
export const takePendingFile = () => invoke<NativeDocument | null>('take_pending_file');

/** The bytes of a document the Rust side read, whichever way it sent them. */
export function contentsOf(doc: NativeDocument): ArrayBuffer {
  if (doc.text !== null) return new TextEncoder().encode(doc.text).buffer as ArrayBuffer;
  const binary = atob(doc.bytes ?? '');
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out.buffer;
}

/** Base64 for the Rust side, in pieces so a large picture does not blow the stack. */
export function base64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

// ---------------------------------------------------------------- settings

export const rememberWindow = (state: WindowState) => invoke<void>('remember_window', { state });
export const recentFiles = () => invoke<Recent[]>('recent_files');
/** Empty Open Recent. The files themselves are untouched. */
export const clearRecent = () => invoke<void>('clear_recent');

// -------------------------------------------------------------- openrouter

export interface Model { id: string; name: string; created: number; free: boolean; promptPrice: number; completionPrice: number }
export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
export type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export type Progress = { kind: 'text'; text: string } | { kind: 'cost'; usd: number };

export const signedIn = () => invoke<boolean>('signed_in');
/** Whether a key saved now would still be there at the next start. */
export const keysRemembered = () => invoke<boolean>('keys_remembered');
export const setKey = (key: string | null) => invoke<boolean>('set_key', { key });
export const signIn = () => invoke<boolean>('sign_in');
export const toolModels = () => invoke<Model[]>('models');
export const stopTurn = () => invoke<void>('stop');

/** One turn of the model, with the reply streamed back as it is written. */
export function complete(
  model: string,
  messages: Message[],
  tools: { name: string; description: string; parameters: unknown }[],
  onProgress: (p: Progress) => void,
): Promise<Message> {
  const progress = new Channel<Progress>();
  progress.onmessage = onProgress;
  return invoke<Message>('complete', { model, messages, tools, progress });
}
