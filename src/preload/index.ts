import { contextBridge, ipcRenderer } from "electron";
import { EVENTS, REQUESTS } from "@shared/channels";

function listen<T>(channel: string) {
  return (listener: (value: T) => void): (() => void) => {
    const handler = (_event: unknown, value: T) => listener(value);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.off(channel, handler);
  };
}

const requests = Object.fromEntries(
  REQUESTS.map((name) => [name, (...args: unknown[]) => ipcRenderer.invoke(name, ...args)]),
);

// Has to match AssistantApi in shared/types.ts.
contextBridge.exposeInMainWorld("assistant", {
  ...requests,
  onStatus: listen(EVENTS.status),
  onChatsChanged: listen(EVENTS.chats),
  onWorkspacesChanged: listen(EVENTS.workspaces),
  onMessage: listen(EVENTS.message),
  onContextChanged: listen(EVENTS.context),
  onArtifactsChanged: listen(EVENTS.artifacts),
  onOpenSettings: listen(EVENTS.openSettings),
  onUpdate: listen(EVENTS.update),
});
