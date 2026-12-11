// Where the extension talks to. Builds for local testing set HIBIRA_BASE
// (and HIBIRA_API when the API is on another host).
declare const __HIBIRA_BASE__: string;
declare const __HIBIRA_API__: string;

// BASE is hibira.io: sign-in (OAuth) runs there, where the person's
// session cookie is.
export const BASE = __HIBIRA_BASE__;

// API is Hibi's API host (api.hibira.io/secretary/v1). hibira.io keeps
// answering the same paths, so older builds keep working.
export const API = __HIBIRA_API__;
