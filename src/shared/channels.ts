/** Names of the messages between the window and the main process. */
export const REQUESTS = [
  "getSettings",
  "changeSettings",
  "getStatus",
  "retrySetup",
  "listChats",
  "searchChats",
  "openChat",
  "renameChat",
  "deleteChat",
  "archiveChat",
  "moveChat",
  "saveDraft",
  "listWorkspaces",
  "createWorkspace",
  "updateWorkspace",
  "deleteWorkspace",
  "addFile",
  "removeFile",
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
  workspaces: "event:workspaces",
  message: "event:message",
  artifacts: "event:artifacts",
  openSettings: "event:open-settings",
} as const;
