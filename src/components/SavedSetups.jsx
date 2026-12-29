import React, { useState, useEffect, useRef } from 'react';
import { useAuth } from '../contexts/AuthContext';
import {
  getUserSimulations,
  saveSimulation,
  deleteSimulation,
} from '../lib/supabase';
import { simulationToState, stateToSimulation } from '../utils/simulationRow';
import { setupErrorMessage } from '../lib/supabaseErrors';
import { setupStore, toLocalSetups, saveLocalSetup, deleteLocalSetup } from '../utils/localSetups';
import { useLocalStore } from '../hooks/useLocalStore';

/**
 * SavedSetups - Dropdown for managing saved simulation setups
 * Saves to the user's account when logged in, otherwise to this browser
 */
export default function SavedSetups({ currentState, onLoadSetup }) {
  const { user } = useAuth();
  // Keyed on the id: supabase-js hands out a new user object on every refresh.
  const userId = user?.id ?? null;
  // Always the account on screen, for replies that arrive after a switch.
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  // Kept with their owner, so one account's setups never show under another.
  const [accountSetups, setAccountSetups] = useState({ userId: null, rows: [] });
  const { items: localItems, unreadable } = useLocalStore(setupStore);
  const setups = [
    ...(userId && accountSetups.userId === userId ? accountSetups.rows : []),
    ...toLocalSetups(localItems),
  ];
  const [loading, setLoading] = useState(false);
  const [showDropdown, setShowDropdown] = useState(false);
  const [showSaveDialog, setShowSaveDialog] = useState(false);
  const [newName, setNewName] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null); // shown in the save dialog
  const [listError, setListError] = useState(null); // shown above the list

  // Load setups when the account changes
  useEffect(() => {
    setListError(null);
    setLoading(false);
    if (userId) loadSetups();
  }, [userId]);

  const loadSetups = async () => {
    setLoading(true);
    setListError(null);
    try {
      const rows = await getUserSimulations(userId);
      if (userIdRef.current === userId) setAccountSetups({ userId, rows });
    } catch (err) {
      console.error('Failed to load setups:', err);
      if (userIdRef.current === userId) {
        setListError(setupErrorMessage(err, "Couldn't load your setups. Please try again."));
      }
    } finally {
      if (userIdRef.current === userId) setLoading(false);
    }
  };

  const handleSave = async () => {
    const name = newName.trim();
    if (!name) return;
    // The auto-save key shadows whatever the user types; refuse so it doesn't
    // get hidden behind the saved-setup filter and look like data loss.
    if (name === '__last_state__') {
      setError('That name is reserved. Try another.');
      return;
    }
    if (name.length > 100) {
      setError('Name too long (max 100 characters).');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      if (userId) {
        await saveSimulation(userId, name, currentState);
        if (userIdRef.current === userId) await loadSetups();
      } else {
        saveLocalSetup({ name, ...stateToSimulation(currentState) });
      }
      setShowSaveDialog(false);
      setNewName('');
    } catch (err) {
      console.error('Failed to save setup:', err);
      setError(setupErrorMessage(err, "Couldn't save this setup. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const handleLoad = async (setup) => {
    const state = simulationToState(setup);
    if (state) {
      onLoadSetup(state);
      setShowDropdown(false);
    }
  };

  const handleDelete = async (setup, e) => {
    e.stopPropagation();
    if (!confirm(`Delete setup "${setup.name}"?`)) return;

    try {
      if (setup.local) {
        deleteLocalSetup(setup.name);
      } else {
        await deleteSimulation(userId, setup.name);
        if (userIdRef.current === userId) await loadSetups();
      }
    } catch (err) {
      console.error('Failed to delete setup:', err);
      setListError(setupErrorMessage(err, "Couldn't delete that setup. Please try again."));
    }
  };

  return (
    <div className="relative">
      <button
        onClick={() => setShowDropdown(!showDropdown)}
        aria-expanded={showDropdown}
        className="px-3 py-1.5 text-sm bg-gray-700 hover:bg-gray-600 rounded-lg transition-colors flex items-center gap-2"
      >
        <span>📁</span>
        <span>Setups</span>
        <span className="text-xs text-gray-400">({setups.length})</span>
      </button>

      {showDropdown && (
        <div className="absolute left-0 top-full mt-2 w-72 bg-gray-800 border border-gray-700 rounded-lg shadow-xl z-50">
          <div className="p-3 border-b border-gray-700">
            <h4 className="font-semibold text-sm">Saved Setups</h4>
          </div>

          {/* Save current button */}
          <div className="p-2 border-b border-gray-700">
            <button
              onClick={() => setShowSaveDialog(true)}
              className="w-full px-3 py-2 text-sm bg-purple-600 hover:bg-purple-500 rounded transition-colors"
            >
              Save Current Setup
            </button>
          </div>

          {/* Setups list */}
          <div className="max-h-64 overflow-y-auto">
            {listError && (
              <p className="p-3 text-center text-red-400 text-sm">{listError}</p>
            )}
            {loading ? (
              <div className="p-4 text-center text-gray-400 text-sm">Loading...</div>
            ) : setups.length === 0 ? (
              !listError && <div className="p-4 text-center text-gray-400 text-sm">No saved setups yet</div>
            ) : (
              setups.map((setup) => (
                <div
                  key={setup.id}
                  onClick={() => handleLoad(setup)}
                  className="px-3 py-2 hover:bg-gray-700 cursor-pointer flex items-center justify-between"
                >
                  <button type="button" className="flex-1 min-w-0 text-left">
                    <div className="text-sm font-medium break-words">{setup.name}</div>
                    <div className="text-xs text-gray-400">
                      {setup.symbol || 'Custom'} • ${setup.current_price} • {setup.axis_settings?.optionPosition === 'short' ? 'Sold' : 'Bought'} {setup.is_call ? 'call' : 'put'}
                      {setup.local && ' • This browser only'}
                    </div>
                  </button>
                  <button
                    onClick={(e) => handleDelete(setup, e)}
                    className="px-2 py-1 text-red-400 hover:text-red-300"
                    title="Delete setup"
                    aria-label={`Delete setup ${setup.name}`}
                  >
                    ×
                  </button>
                </div>
              ))
            )}
            {unreadable > 0 && (
              <p className="p-3 text-xs text-gray-400">
                {unreadable} saved {unreadable === 1 ? 'setup' : 'setups'} in this browser couldn't be read.
              </p>
            )}
          </div>

          <div className="p-2 border-t border-gray-700">
            <button
              onClick={() => setShowDropdown(false)}
              className="w-full px-3 py-1 text-sm text-gray-400 hover:text-white"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* Save dialog */}
      {showSaveDialog && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div role="dialog" aria-label="Save setup" className="bg-gray-800 rounded-lg p-4 w-80">
            <h4 className="text-lg font-semibold mb-4">Save Setup</h4>

            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Setup name..."
              aria-label="Setup name"
              className="w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded mb-2 focus:outline-none focus:border-purple-500"
              autoFocus
              onKeyDown={(e) => e.key === 'Enter' && handleSave()}
            />

            {!user && (
              <p className="text-gray-400 text-xs mb-2">Saved in this browser only.</p>
            )}
            {error && (
              <p className="text-red-400 text-xs mb-2">{error}</p>
            )}

            <div className="flex gap-2 mt-4">
              <button
                onClick={() => setShowSaveDialog(false)}
                className="flex-1 px-3 py-2 bg-gray-700 hover:bg-gray-600 rounded transition-colors"
                disabled={saving}
              >
                Cancel
              </button>
              <button
                onClick={handleSave}
                disabled={saving || !newName.trim()}
                className="flex-1 px-3 py-2 bg-purple-600 hover:bg-purple-500 rounded transition-colors disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
