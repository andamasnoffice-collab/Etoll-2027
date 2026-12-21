import React from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleProvider, testFirestoreConnection } from '../lib/firebase';
import { checkAdminDocExists } from '../services/firestoreService';
import { BOOTSTRAPPED_ADMIN_EMAIL } from '../types/rekaptoll';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  isAdmin: boolean;
  roleLabel: 'Admin' | 'Tamu';
  connectionState: 'checking' | 'connected' | 'offline' | 'error';
  signInWithGoogle: () => Promise<{ isAdmin: boolean; email: string | null }>;
  logout: () => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue>({
  user: null,
  authReady: false,
  isAdmin: false,
  roleLabel: 'Tamu',
  connectionState: 'checking',
  signInWithGoogle: async () => ({ isAdmin: false, email: null }),
  logout: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = React.useState<User | null>(null);
  const [authReady, setAuthReady] = React.useState(false);
  const [isAdmin, setIsAdmin] = React.useState(false);
  const [connectionState, setConnectionState] = React.useState<
    'checking' | 'connected' | 'offline' | 'error'
  >('checking');

  React.useEffect(() => {
    let active = true;
    testFirestoreConnection().then((state) => {
      if (active) setConnectionState(state);
    });
    return () => {
      active = false;
    };
  }, []);

  React.useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      if (!currentUser || !currentUser.emailVerified) {
        setIsAdmin(false);
        setAuthReady(true);
        return;
      }

      if (currentUser.email === BOOTSTRAPPED_ADMIN_EMAIL) {
        setIsAdmin(true);
        setAuthReady(true);
        return;
      }

      const exists = await checkAdminDocExists(currentUser.uid);
      setIsAdmin(exists);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  const signInWithGoogle = React.useCallback(async () => {
    const result = await signInWithPopup(auth, googleProvider);
    const signedInUser = result.user;
    let admin = false;
    if (signedInUser.emailVerified) {
      if (signedInUser.email === BOOTSTRAPPED_ADMIN_EMAIL) {
        admin = true;
      } else {
        admin = await checkAdminDocExists(signedInUser.uid);
      }
    }
    setUser(signedInUser);
    setIsAdmin(admin);
    return { isAdmin: admin, email: signedInUser.email };
  }, []);

  const logout = React.useCallback(async () => {
    await signOut(auth);
    setUser(null);
    setIsAdmin(false);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        isAdmin,
        roleLabel: isAdmin ? 'Admin' : 'Tamu',
        connectionState,
        signInWithGoogle,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return React.useContext(AuthContext);
}
