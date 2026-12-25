import { Toaster } from "sonner";
import ArchivePage from "./components/ArchivePage";
import ArtifactPanel from "./components/ArtifactPanel";
import ChatPane from "./components/ChatPane";
import SettingsPage from "./components/SettingsPage";
import SetupScreen from "./components/SetupScreen";
import Sidebar from "./components/Sidebar";
import WorkspacePage from "./components/WorkspacePage";
import { useStore } from "./store";

export default function App() {
  const setup = useStore((state) => state.status.setup);
  const pane = useStore((state) => state.pane);
  const page = useStore((state) => state.page);
  const workspaceId = useStore((state) => state.workspaceId);
  const settingsOpen = useStore((state) => state.settingsOpen);
  const settingUp =
    setup.state === "installing" || setup.state === "downloading" || setup.state === "error";

  return (
    <div className="relative flex h-full bg-page text-ink">
      <Sidebar />
      <main className="flex min-w-0 flex-1 flex-col border-l border-line bg-surface">
        {settingsOpen ? (
          <SettingsPage />
        ) : settingUp ? (
          <SetupScreen setup={setup} />
        ) : page === "workspace" && workspaceId ? (
          <WorkspacePage key={workspaceId} id={workspaceId} />
        ) : page === "archive" ? (
          <ArchivePage />
        ) : (
          <ChatPane key={pane} pane={pane} />
        )}
      </main>
      {!settingUp && !settingsOpen && <ArtifactPanel />}
      <Toaster
        position="top-center"
        toastOptions={{
          style: {
            background: "var(--tooltip-bg)",
            color: "var(--tooltip-fg)",
            borderColor: "var(--tooltip-border)",
          },
        }}
      />
    </div>
  );
}
