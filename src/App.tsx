import { AppShell } from './components/layout/AppShell';
import { AppProvider, useApp } from './context/AppContext';
import { CreateRoomPage } from './pages/CreateRoomPage';
import { JoinRoomPage } from './pages/JoinRoomPage';
import { LandingPage } from './pages/LandingPage';
import { SettingsPage } from './pages/SettingsPage';
import { VoiceRoomPage } from './pages/VoiceRoomPage';

function AppRouter() {
  const { route, activeRoomId, userId, exitRoom } = useApp();

  if (route === 'room' && activeRoomId && userId) {
    return (
      <VoiceRoomPage
        roomId={activeRoomId}
        selfUserId={userId}
        onExitRoom={() => exitRoom()}
      />
    );
  }

  switch (route) {
    case 'create':
      return <CreateRoomPage />;
    case 'join':
      return <JoinRoomPage />;
    case 'settings':
      return <SettingsPage />;
    case 'landing':
    default:
      return <LandingPage />;
  }
}

export function App() {
  return (
    <AppProvider>
      <AppShell>
        <AppRouter />
      </AppShell>
    </AppProvider>
  );
}

export default App;
