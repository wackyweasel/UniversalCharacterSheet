import { Component, type ErrorInfo, type ReactNode, useEffect } from 'react';
import { useStore } from './store/useStore';
import CharacterList from './components/CharacterList';
import ChangelogDialog, { useChangelogOnLoad } from './components/ChangelogDialog';
import DicePhysicsOverlay from './components/DicePhysicsOverlay';
import DiceResultHost from './components/DiceResultDialog';
import EventPromptHost from './components/events/EventPromptDialog';
import Sheet from './components/Sheet';
import StorageWarning from './components/StorageWarning';
import UpdatePrompt from './components/UpdatePrompt';
import { useTelemetryStore } from './store/useTelemetryStore';
import { useStorageWorkspaceStore } from './store/useStorageWorkspaceStore';
import WorkspaceConflictDialog from './components/WorkspaceConflictDialog';
import GoogleDriveAutoReconnect from './components/GoogleDriveAutoReconnect';
import SessionDialog, { SessionIndicator } from './components/SessionDialog';
import GmSheetPeekModal from './components/GmSheetPeekModal';
import { clipText } from './utils/errorReporting';
import { clearJoinHash, readJoinLinkFromLocation, useSessionStore } from './store/useSessionStore';

interface SheetErrorBoundaryProps {
  children: ReactNode;
}

interface SheetErrorBoundaryState {
  hasError: boolean;
}

function isDarkModeEnabled() {
  const storedDarkMode = localStorage.getItem('ucs:darkMode');
  return storedDarkMode !== null
    ? storedDarkMode === 'true'
    : window.matchMedia('(prefers-color-scheme: dark)').matches;
}

/** Only the error and the code locations are reported; never character content. Session ids are redacted. */
function reportRenderFailure(error: Error, errorInfo: ErrorInfo) {
  try {
    const clip = clipText;
    const { activeCharacterId, characters } = useStore.getState();
    const character = characters.find((candidate) => candidate.id === activeCharacterId);
    useTelemetryStore.getState().recordEvent({
      eventName: 'character_render_failed',
      category: 'app',
      characterId: activeCharacterId,
      source: 'error_boundary',
      metadata: {
        errorName: error.name,
        message: clip(error.message, 2, 200),
        stack: clip(error.stack, 6, 600),
        componentStack: clip(errorInfo.componentStack, 8, 400),
        sheetCount: character?.sheets.length,
        widgetCount: character?.sheets.reduce((total, sheet) => total + sheet.widgets.length, 0),
      },
    });
  } catch {
    // Reporting must never break the fallback screen.
  }
}

class SheetErrorBoundary extends Component<SheetErrorBoundaryProps, SheetErrorBoundaryState> {
  state: SheetErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): SheetErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('Failed to render character sheet', error, errorInfo);
    reportRenderFailure(error, errorInfo);
  }

  render() {
    if (!this.state.hasError) return this.props.children;

    const darkMode = isDarkModeEnabled();

    return (
      <main className={`h-full flex items-center justify-center p-6 ${darkMode ? 'bg-black text-white' : 'bg-gray-100 text-gray-900'}`}>
        <section className={`w-full max-w-lg border p-6 ${darkMode ? 'border-white/30 bg-black' : 'border-gray-300 bg-white'}`}>
          <h1 className="text-xl font-bold">This character could not be displayed</h1>
          <p className={`mt-3 text-sm ${darkMode ? 'text-white/60' : 'text-gray-600'}`}>
            Its saved data is still intact. Return to the character list to create a backup or open another character.
          </p>
          <button
            type="button"
            className={`mt-5 border px-4 py-2 font-bold ${darkMode ? 'border-white/40 hover:bg-white/10' : 'border-gray-400 hover:bg-gray-100'}`}
            onClick={() => useStore.getState().selectCharacter(null)}
          >
            Return to characters
          </button>
        </section>
      </main>
    );
  }
}

function App() {
  const activeCharacterId = useStore((state) => state.activeCharacterId);
  const guestHasNoCharacter = useSessionStore((state) => state.role === 'guest' && state.noCharacter);
  const recordVisit = useTelemetryStore((state) => state.recordVisit);
  const isWorkspaceHydrated = useStorageWorkspaceStore((state) => state.isHydrated);
  const isSwitchingWorkspace = useStorageWorkspaceStore((state) => state.isSwitchingWorkspace);
  const workspaceSyncStatus = useStorageWorkspaceStore((state) => state.syncStatus);
  const workspaceError = useStorageWorkspaceStore((state) => state.error);
  const initializeWorkspaces = useStorageWorkspaceStore((state) => state.initialize);
  const driveStartupPending = useStorageWorkspaceStore((state) => state.driveStartupPending);
  const endDriveStartup = useStorageWorkspaceStore((state) => state.endDriveStartup);
  const resetBrowserWorkspace = useStorageWorkspaceStore((state) => state.resetBrowserWorkspace);
  const darkMode = isDarkModeEnabled();
  const [changelog, closeChangelog] = useChangelogOnLoad(isWorkspaceHydrated && !isSwitchingWorkspace);

  useEffect(() => {
    void initializeWorkspaces();
  }, [initializeWorkspaces]);

  useEffect(() => {
    recordVisit();
  }, [activeCharacterId, recordVisit]);

  // A join link (#join=<session id>[&role=spectator]) opens a confirmation once the workspace has loaded.
  useEffect(() => {
    if (!isWorkspaceHydrated) return;
    const openJoinLink = () => {
      const parsed = readJoinLinkFromLocation();
      if (!parsed) return;
      clearJoinHash();
      useSessionStore.getState().setPendingJoinId(parsed.hostId, parsed.role);
    };
    openJoinLink();
    window.addEventListener('hashchange', openJoinLink);
    return () => window.removeEventListener('hashchange', openJoinLink);
  }, [isWorkspaceHydrated]);

  useEffect(() => {
    const visualViewport = window.visualViewport;
    if (!visualViewport) return;

    const updateVisualViewport = () => {
      document.documentElement.style.setProperty(
        '--visual-viewport-height',
        `${visualViewport.height}px`,
      );
      document.documentElement.style.setProperty(
        '--visual-viewport-offset-top',
        `${visualViewport.offsetTop}px`,
      );
    };

    updateVisualViewport();
    visualViewport.addEventListener('resize', updateVisualViewport);
    visualViewport.addEventListener('scroll', updateVisualViewport);

    return () => {
      visualViewport.removeEventListener('resize', updateVisualViewport);
      visualViewport.removeEventListener('scroll', updateVisualViewport);
      document.documentElement.style.removeProperty('--visual-viewport-height');
      document.documentElement.style.removeProperty('--visual-viewport-offset-top');
    };
  }, []);

  return (
    <div className={`h-full font-mono overflow-hidden ${darkMode ? 'bg-black text-white' : 'bg-gray-100 text-gray-900'}`}>
      <UpdatePrompt />
      <StorageWarning />
      <GoogleDriveAutoReconnect />
      {!isSwitchingWorkspace && <WorkspaceConflictDialog darkMode={darkMode} />}
      {!isWorkspaceHydrated || isSwitchingWorkspace || driveStartupPending ? (
        <main className={`h-full flex items-center justify-center p-6 ${darkMode ? 'bg-black text-white' : 'bg-gray-100 text-gray-900'}`}>
          {!isSwitchingWorkspace && workspaceSyncStatus === 'error' ? (
            <section className={`w-full max-w-lg border p-6 ${darkMode ? 'border-white/30 bg-black' : 'border-gray-300 bg-white'}`}>
              <h1 className="text-xl font-bold">Workspace could not be loaded</h1>
              <p role="alert" className={`mt-3 text-sm ${darkMode ? 'text-amber-300' : 'text-red-700'}`}>
                {workspaceError ?? 'The workspace data is invalid or unavailable.'}
              </p>
              <p className={`mt-3 text-sm ${darkMode ? 'text-white/60' : 'text-gray-600'}`}>
                Try again, or reset the Browser workspace if its saved data is damaged. Directory and Google Drive workspace files will not be deleted.
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void initializeWorkspaces()}
                  className={`border px-4 py-2 font-bold ${darkMode ? 'border-white/40 hover:bg-white/10' : 'border-gray-400 hover:bg-gray-100'}`}
                >
                  Try again
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!window.confirm('Reset the Browser workspace? Its characters, timelines, themes, templates, and presets stored in this browser will be permanently deleted.')) return;
                    void resetBrowserWorkspace();
                  }}
                  className={`border px-4 py-2 font-bold ${darkMode ? 'border-red-400 text-red-300 hover:bg-red-500/10' : 'border-red-500 text-red-700 hover:bg-red-50'}`}
                >
                  Reset Browser workspace
                </button>
              </div>
            </section>
          ) : driveStartupPending ? (
            <section className="text-center">
              <p className="font-bold">Connecting to Google Drive...</p>
              <p className={`mt-2 text-sm ${darkMode ? 'text-white/60' : 'text-gray-600'}`}>Sign in if prompted. Your saved copy stays safe on this device.</p>
              <button
                type="button"
                onClick={endDriveStartup}
                className={`mt-4 border px-4 py-2 font-bold ${darkMode ? 'border-white/40 hover:bg-white/10' : 'border-gray-400 hover:bg-gray-100'}`}
              >
                Continue offline
              </button>
            </section>
          ) : (
            <p className="font-bold">{isSwitchingWorkspace ? 'Switching workspace...' : 'Loading workspace...'}</p>
          )}
        </main>
      ) : guestHasNoCharacter ? (
        <main className={`h-full flex items-center justify-center p-6 text-sm ${darkMode ? 'bg-black text-white/50' : 'bg-gray-100 text-gray-500'}`}>
          <p>No character is shared with you right now.</p>
        </main>
      ) : activeCharacterId ? (
        <SheetErrorBoundary key={activeCharacterId}>
          <Sheet />
        </SheetErrorBoundary>
      ) : <CharacterList />}
      {changelog && <ChangelogDialog darkMode={darkMode} onClose={closeChangelog} lastSeenVersion={changelog.lastSeenVersion} />}
      {!isSwitchingWorkspace && <DicePhysicsOverlay />}
      <DiceResultHost />
      <EventPromptHost />
      <SessionIndicator />
      <SessionDialog />
      <GmSheetPeekModal />
    </div>
  );
}

export default App;
