import React from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import AppShell from 'renderer/components/layout/AppShell';
import StateLayout from 'renderer/components/layout/StateLayout';
import InsideLoading from 'renderer/components/loading/InsideLoading';
import NoConnection from 'renderer/components/connection/NoConnection';
import StoreUnlinked from 'renderer/components/connection/StoreUnlinked';
import StoreGate from 'renderer/components/store/StoreGate';
import { hasStoreToChoose } from 'renderer/components/store/storeDecision';
import { useAuth } from 'renderer/providers/auth';
import { useLogout } from 'renderer/hooks/useLogout';

// A layout route: the six screens are its children, so the AppShell (and the socket hooks it owns)
// stays mounted while the operator navigates. One ProtectedRoute per screen would remount it each time.
const ProtectedRoute: React.FC = () => {
  const { sessionStatus, retrySession, restaurants } = useAuth();
  const logout = useLogout();

  if (sessionStatus === 'loading') {
    return (
      <StateLayout>
        <InsideLoading />
      </StateLayout>
    );
  }

  if (sessionStatus === 'unreachable') {
    return (
      <StateLayout>
        <NoConnection onRetry={retrySession} />
      </StateLayout>
    );
  }

  if (sessionStatus === 'store-unlinked') {
    return (
      <StateLayout>
        <StoreUnlinked onRetry={retrySession} onLogout={logout} />
      </StateLayout>
    );
  }

  if (sessionStatus === 'unauthenticated') {
    return <Navigate to="/login" replace />;
  }

  const shell = (
    <AppShell>
      <Outlet />
    </AppShell>
  );

  // Conta de uma loja só (301 das 302) segue direto para o shell: sem tela, sem leitura de preferência
  // e sem requisição a mais (RN-09). Só quem tem o que escolher passa pelo StoreGate (RN-07).
  return hasStoreToChoose(restaurants) ? <StoreGate>{shell}</StoreGate> : shell;
};

export default ProtectedRoute;
