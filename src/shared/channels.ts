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
  "listArtifacts",
  "showArtifactInFolder",
  "askForMicrophone",
  "openMicrophoneSettings",
  "transcribe",
] as const;

export type Request = (typeof REQUESTS)[number];

export const EVENTS = {
  status: "event:status",
  chats: "event:chats",
  message: "event:message",
  artifacts: "event:artifacts",
} as const;
