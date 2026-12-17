import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, authFetch, logOut } from '../lib/firebase.ts';
import type { UserProfile } from '../types/truthlens.ts';
import { useTheme } from './ThemeContext.tsx';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  loading: boolean;
  profileError: string | null;
  refreshProfile: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);
  const { setThemePreference } = useTheme();

  const loadBackendProfile = useCallback(async () => {
    try {
      setProfileError(null);
      const resp = await authFetch('/api/me');
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'Unable to verify session with server.');
      }
      const data = (await resp.json()) as { user: UserProfile };
      setProfile(data.user);
      if (data.user.themePreference) {
        setThemePreference(data.user.themePreference);
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Profile load failed';
      setProfileError(msg);
      setProfile(null);
    }
  }, [setThemePreference]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        await loadBackendProfile();
      } else {
        setProfile(null);
        setProfileError(null);
      }
      setLoading(false);
    });
    return () => unsubscribe();
  }, [loadBackendProfile]);

  const signOutUser = async () => {
    await logOut();
    setProfile(null);
  };

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        loading,
        profileError,
        refreshProfile: loadBackendProfile,
        signOutUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
