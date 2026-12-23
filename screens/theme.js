import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Appearance, StyleSheet, useColorScheme } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { darkColors, lightColors, palettes, savedTheme, themeScheme } from '../lib/theme-colors';

// The splash screen stays up until the saved choice is known.
SplashScreen.preventAutoHideAsync().catch(() => {});

const ThemeContext = createContext(null);

// { colors, scheme, theme, setTheme }: scheme is 'light' or 'dark', theme is the choice in Settings.
export const useTheme = () => useContext(ThemeContext);

// Turns colors => styles into a hook. Each theme's sheet is made once, on first use.
export function themedStyles(create) {
  const sheets = {};
  return function useStyles() {
    const { scheme } = useTheme();
    return sheets[scheme] ??= StyleSheet.create(create(palettes[scheme]));
  };
}

// The choice belongs to this phone, so it stays out of the ledger and its backups.
export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(null);
  const scheme = themeScheme(theme, useColorScheme());

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem('theme').catch(() => null).then(value => { if (active) setTheme(savedTheme(value)); });
    return () => { active = false; };
  }, []);

  // System dialogs, pickers and the keyboard follow the choice too. null hands it back to the phone.
  useEffect(() => {
    if (!theme) return;
    Appearance.setColorScheme?.(theme === 'system' ? null : theme);
    SplashScreen.hide();
  }, [theme]);

  // This shows behind the app for a moment, for example while the keyboard opens.
  const dark = theme != null && scheme === 'dark';
  useEffect(() => {
    if (!dark) return;
    SystemUI.setBackgroundColorAsync(darkColors.paper).catch(() => {});
    return () => { SystemUI.setBackgroundColorAsync(lightColors.paper).catch(() => {}); };
  }, [dark]);

  const value = useMemo(() => ({
    colors: palettes[scheme], scheme, theme,
    setTheme: choice => {
      setTheme(choice);
      AsyncStorage.setItem('theme', choice).catch(() => {});
    },
  }), [scheme, theme]);

  // Nothing is drawn until the choice is known, so the first screen never shows in the wrong colours.
  if (!theme) return null;
  return (
    <ThemeContext.Provider value={value}>
      <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
      {children}
    </ThemeContext.Provider>
  );
}
