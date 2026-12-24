/** Names of the messages between the window and the main process. */
export const REQUESTS = [
  "getStatus",
  "retrySetup",
  "listChats",
  "searchChats",
  "openChat",
  "renameChat",
  "deleteChat",
  "saveDraft",
  "sendMessage",
  "answerAgain",
  "stopAnswer",
  "askForMicrophone",
  "openMicrophoneSettings",
  "transcribe",
] as const;

export type Request = (typeof REQUESTS)[number];

export const EVENTS = {
  status: "event:status",
  chats: "event:chats",
  message: "event:message",
} as const;
