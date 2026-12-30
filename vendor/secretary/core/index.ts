// The shared core: no globals, no script-tag bootstrap. A page imports it
// through index.ts; a browser extension can import the parts it needs.
export { Secretary, type SecretaryOptions } from './secretary';
export { HttpTransport, SecretaryError, type Auth } from './api';
export { LocalPage, type PageAdapter, type PageSignals } from './page';
export { Panel, type PanelOptions, type PanelEvents, type Theme, type Launcher } from './panel';
export { ask, resume, trimHistory, MAX_STEPS, type RunHooks, type RunState, type Step, type Transport, type TurnRequest } from './runner';
export { builtinTools, customTool, toolSpecs, resultText } from './tools';
export { authPage, decideClick, decideSelect, decideType, type Decision, type Target } from './policy';
export { snapshot, find } from './read';
export { click, type as typeInto, choose, settle, describe, formSummary, insertFocused, Refs } from './dom';
export { listenDoorbell, parseRing, type Doorbell, type DoorbellConfig, type Ring } from './doorbell';
export { pickLang, STRINGS, type Lang } from './i18n';
export { webMCPTools } from './webmcp';
export type { FromSchema, JSONSchema, ObjectSchema } from './schema';
export type { Block, Message, Tool, ToolDef, ToolContext, Check, Summary, TurnResult, PanelInfo } from './types';
export { BrowserSpeech, SegmentTranslator, SPEECH_LANGS, translationTag, formatDuration, type SpeechProvider, type ListenOptions, type ListenSession, type VoiceMode, type EndReason, type Translated } from './speech';
export type { PageState } from './progress';
