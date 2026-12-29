import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import {
  supabase,
  isSupabaseConfigured,
  signIn as supabaseSignIn,
  signUp as supabaseSignUp,
  signOut as supabaseSignOut,
  onAuthStateChange,
  getUserApiKeys,
  saveUserApiKey,
  deleteUserApiKey,
} from '../lib/supabase';
import { withTimeout } from '../lib/supabaseErrors';
import {
  getStoredApiKeys,
  storeApiKey,
  removeApiKey,
} from '../api/providers/index.js';

const AuthContext = createContext(null);

// How long the header waits for a saved session before offering sign-in.
const SESSION_TIMEOUT = 5000;

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [apiKeys, setApiKeys] = useState(() => getStoredApiKeys());
  // The account signed in right now, for replies that arrive after a switch.
  const userIdRef = useRef(null);

  // Show a session's user and load their API keys, or fall back to the ones in
  // this browser when signed out.
  const applySession = (session) => {
    const userId = session?.user?.id ?? null;
    // Drop the last account's keys right away, not when the new ones arrive.
    if (userId === null || userId !== userIdRef.current) setApiKeys(getStoredApiKeys());
    userIdRef.current = userId;
    setUser(session?.user ?? null);
    if (userId) loadUserApiKeys(userId);
  };

  // Check auth state on mount
  useEffect(() => {
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return;
    }

    // Get initial session. Without a catch, a Supabase outage / network
    // failure leaves `loading` stuck on true forever and any auth-gated UI
    // (like the user menu spinner) never resolves. It also needs a time limit:
    // with an expired session, supabase-js retries the refresh for about 30s
    // per call while offline. If the refresh does succeed later, the
    // onAuthStateChange listener below still signs the user in.
    withTimeout(supabase.auth.getSession(), SESSION_TIMEOUT)
      .then(({ data: { session } }) => {
        // A sign-in that finished first is newer than this answer.
        if (userIdRef.current === null) applySession(session);
      })
      .catch((err) => {
        console.warn('Supabase getSession failed:', err?.message || err);
      })
      .finally(() => {
        setLoading(false);
      });

    // Listen for auth changes
    const { data: { subscription } } = onAuthStateChange((_event, session) => {
      applySession(session);
    });

    return () => subscription.unsubscribe();
  }, []);

  // Load API keys from Supabase for logged-in user
  const loadUserApiKeys = async (userId) => {
    try {
      const keys = await getUserApiKeys(userId);
      if (userIdRef.current !== userId) return;
      // Keys entered in this browser stay usable; an account key wins.
      const keyMap = { ...getStoredApiKeys() };
      keys.forEach(({ provider, api_key }) => {
        keyMap[provider] = api_key;
      });
      setApiKeys(keyMap);
    } catch (error) {
      console.error('Failed to load API keys:', error);
      if (userIdRef.current !== userId) return;
      // Fall back to localStorage
      setApiKeys(getStoredApiKeys());
    }
  };

  // Sign in
  const signIn = async (email, password) => {
    if (!isSupabaseConfigured()) {
      throw new Error('Authentication not configured');
    }
    const { user } = await supabaseSignIn(email, password);
    return user;
  };

  // Sign up
  const signUp = async (email, password) => {
    if (!isSupabaseConfigured()) {
      throw new Error('Authentication not configured');
    }
    const { user } = await supabaseSignUp(email, password);
    return user;
  };

  // Sign out
  const signOut = async () => {
    if (!isSupabaseConfigured()) {
      throw new Error('Authentication not configured');
    }
    await supabaseSignOut();
    setApiKeys(getStoredApiKeys());
  };

  // Save API key (to Supabase if logged in, otherwise localStorage)
  const saveApiKey = async (provider, apiKey) => {
    if (user && isSupabaseConfigured()) {
      await saveUserApiKey(user.id, provider, apiKey);
    } else {
      storeApiKey(provider, apiKey);
    }
    setApiKeys(prev => ({ ...prev, [provider]: apiKey }));
  };

  // Remove API key
  const removeKey = async (provider) => {
    if (user && isSupabaseConfigured()) {
      await deleteUserApiKey(user.id, provider);
    } else {
      removeApiKey(provider);
    }
    setApiKeys(prev => {
      const newKeys = { ...prev };
      delete newKeys[provider];
      return newKeys;
    });
  };

  const value = {
    user,
    loading,
    apiKeys,
    isAuthenticated: !!user,
    isConfigured: isSupabaseConfigured(),
    signIn,
    signUp,
    signOut,
    saveApiKey,
    removeApiKey: removeKey,
    setApiKeys,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

export default AuthContext;
