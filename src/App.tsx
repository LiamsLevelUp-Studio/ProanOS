import { BootScreen } from './os/BootScreen';
import { DesktopShell } from './os/DesktopShell';
import { LoginScreen } from './os/LoginScreen';
import { OsProvider, useOs } from './os/OsContext';

function ProanOsRoot() {
  const { stage } = useOs();
  if (stage === 'booting') return <BootScreen />;
  if (stage === 'login') return <LoginScreen />;
  return <DesktopShell />;
}

export default function App() {
  return (
    <OsProvider>
      <ProanOsRoot />
    </OsProvider>
  );
}
