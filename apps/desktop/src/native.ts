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

export interface NativeDocument { path: string; name: string; text: string | null; bytes: string | null }
export interface Recent { path: string; name: string }
export interface WindowState { width: number; height: number; x: number | null; y: number | null; maximised: boolean }
export interface Settings { window: WindowState; recent: Recent[]; model: string | null; guideSeen: boolean }

/** A failure from the Rust side, with why it matters. */
export interface Failed { message: string; signsOut: boolean; cancelled: boolean }

export const isFailed = (err: unknown): err is Failed =>
  typeof err === 'object' && err !== null && 'message' in err && 'signsOut' in err;

/** The message of whatever went wrong, from Rust or from here. */
export const reason = (err: unknown): string =>
  isFailed(err) ? err.message : err instanceof Error ? err.message : String(err);

// ------------------------------------------------------------------- files

export const openDialog = () => invoke<NativeDocument | null>('open_dialog');
export const openPath = (path: string) => invoke<NativeDocument>('open_file', { path });
export const saveDialog = (name: string, kind: string, contents: { text?: string; bytes?: string }) =>
  invoke<string | null>('save_dialog', { name, kind, contents });
export const saveOpenFile = (contents: { text?: string; bytes?: string }) =>
  invoke<string | null>('save_open_file', { contents });
export const openFilePath = () => invoke<string | null>('open_file_path');
export const closeFile = () => invoke<void>('close_file');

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

export const settings = () => invoke<Settings>('settings_get');
export const rememberModel = (model: string) => invoke<void>('remember_model', { model });
export const rememberGuide = () => invoke<void>('remember_guide');
export const rememberWindow = (state: WindowState) => invoke<void>('remember_window', { state });
export const recentFiles = () => invoke<Recent[]>('recent_files');

// -------------------------------------------------------------- openrouter

export interface Model { id: string; name: string; created: number; free: boolean; promptPrice: number; completionPrice: number }
export interface ToolCall { id: string; type: 'function'; function: { name: string; arguments: string } }
export type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

export type Progress = { kind: 'text'; text: string } | { kind: 'cost'; usd: number };

export const signedIn = () => invoke<boolean>('signed_in');
export const setKey = (key: string | null) => invoke<boolean>('set_key', { key });
export const signIn = () => invoke<boolean>('sign_in');
export const toolModels = () => invoke<Model[]>('models');
export const creditLeft = () => invoke<number | null>('credit');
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
