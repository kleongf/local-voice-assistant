import { useState } from "react";
import { Toaster } from "sonner";
import ArchivePage from "./components/ArchivePage";
import ArtifactPanel from "./components/ArtifactPanel";
import ChatPane from "./components/ChatPane";
import SetupScreen from "./components/SetupScreen";
import Sidebar from "./components/Sidebar";
import WorkspacePage from "./components/WorkspacePage";
import { useStore } from "./store";

export default function App() {
  const setup = useStore((state) => state.status.setup);
  const pane = useStore((state) => state.pane);
  const page = useStore((state) => state.page);
  const workspaceId = useStore((state) => state.workspaceId);
  const [collapsed, setCollapsed] = useState(() => window.innerWidth < 720);
  const settingUp =
    setup.state === "installing" || setup.state === "downloading" || setup.state === "error";

  return (
    <div className="relative flex h-full bg-page text-ink">
      <Sidebar collapsed={collapsed} onCollapse={setCollapsed} />
      <main className="flex min-w-0 flex-1 flex-col border-l border-line bg-surface">
        {settingUp ? (
          <SetupScreen setup={setup} />
        ) : page === "workspace" && workspaceId ? (
          <WorkspacePage key={workspaceId} id={workspaceId} />
        ) : page === "archive" ? (
          <ArchivePage />
        ) : (
          <ChatPane key={pane} pane={pane} />
        )}
      </main>
      {!settingUp && <ArtifactPanel />}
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
