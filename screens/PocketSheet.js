import React, { useEffect, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Modal, Platform, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from './PocketText';
import { PocketIcon, useReducedMotion } from './budgetUi';
import { themedStyles } from './theme';

export default function PocketSheet({ title, onClose, children, footer, compact = false, half = false, aboveKeyboard = false }) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const { height: windowHeight } = useWindowDimensions();
  const [height, setHeight] = useState(0);
  const [keyboardVisible, setKeyboardVisible] = useState(() => Keyboard.isVisible());
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const android = Platform.OS === 'android';
  const resized = android && height > 0 && height < windowHeight - insets.top - insets.bottom - 96;
  const keyboardOpen = keyboardVisible || resized;
  // Newer Android versions draw the keyboard over the sheet instead of making room for it.
  // The reported height leaves out the navigation bar.
  const lift = aboveKeyboard && android && keyboardVisible && !resized ? keyboardHeight + insets.bottom : 0;

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', event => { setKeyboardHeight(event.endCoordinates.height); setKeyboardVisible(true); });
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);

  return (
    <Modal animationType={reduced ? 'none' : 'slide'} transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={android ? undefined : 'padding'} onLayout={event => setHeight(event.nativeEvent.layout.height)}
        style={[styles.overlay, !android && { paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }, lift > 0 && { paddingTop: insets.top, paddingBottom: lift }]}>
        <View style={[styles.sheet, half ? { height: keyboardOpen ? '96%' : '56%' } : compact ? styles.compact : styles.full,
          { paddingBottom: keyboardOpen ? 8 : Math.max(12, insets.bottom) }]}>
          <View style={styles.handle} />
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>{title}</Text>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={styles.close}>
              <PocketIcon name="close" size={20} />
            </TouchableOpacity>
          </View>
          {children}
          {footer?.(keyboardOpen)}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const useStyles = themedStyles(colors => ({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: { backgroundColor: colors.paper, borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 16 },
  full: { height: '96%' },
  compact: { maxHeight: '94%', flexShrink: 1 },
  handle: { width: 34, height: 4, borderRadius: 3, alignSelf: 'center', marginTop: 8, backgroundColor: colors.line },
  header: { minHeight: 49, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  title: { flex: 1, color: colors.ink, fontSize: 21, fontWeight: '800', letterSpacing: -0.4 },
  close: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, borderRadius: 8 },
}));
