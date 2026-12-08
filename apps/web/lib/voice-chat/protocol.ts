export const CHAT_HISTORY_PAGE_SIZE = 100;
export const CHAT_BALANCE_ERROR = 'insufficient_credits';
export const CHAT_ROUTE = '/api/voice-chat/chat';

/** Call page URL for a linked conversation; `record=1` keeps the Record button. */
export function conversationCallHref(id: string, recordingEnabled?: boolean) {
  return `/dashboard/call?conversation=${id}${recordingEnabled ? '&record=1' : ''}`;
}
