import React, { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Switch, TouchableOpacity, View } from 'react-native';
import { lucideLicense } from '../assets/lucide-license';
import { paymentSources } from '../lib/budget-store';
import { themeChoices } from '../lib/theme-colors';
import { Text, TextInput } from './PocketText';
import { ScreenTitle, PocketIcon, SectionHeader, TextAction, usePocketLayout } from './budgetUi';
import { themedStyles, useTheme } from './theme';

function ActionRow({ icon, label, description, onPress, divided, expanded }) {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityState={expanded == null ? undefined : { expanded }}
      onPress={onPress} style={[styles.actionRow, divided && styles.divider]}>
      <View style={styles.actionIcon}><PocketIcon name={icon} size={18} color={colors.action} /></View>
      <View style={styles.grow}>
        <Text style={styles.rowTitle}>{label}</Text>
        {description && <Text style={styles.body}>{description}</Text>}
      </View>
      <PocketIcon name={expanded ? 'down' : 'chevron'} size={16} color={colors.muted} />
    </TouchableOpacity>
  );
}

function Segments({ options, selected, onSelect }) {
  const styles = useStyles();
  return (
    <View style={styles.segment} accessibilityRole="radiogroup">
      {options.map(([value, label]) => (
        <TouchableOpacity key={value} accessibilityRole="radio" accessibilityState={{ checked: selected === value }}
          onPress={() => onSelect(value)} style={[styles.segmentItem, selected === value && styles.segmentActive]}>
          <Text style={[styles.segmentText, selected === value && styles.segmentTextActive]}>{label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

function AppearanceSection() {
  const { theme, setTheme } = useTheme();
  const pocketLayout = usePocketLayout();
  const styles = useStyles();
  return (
    <View style={styles.section}>
      <SectionHeader title="Appearance" />
      <View style={[pocketLayout.card, styles.list, styles.helperCard]}>
        <Segments options={themeChoices} selected={theme} onSelect={setTheme} />
        <Text style={styles.body}>Home screen widgets always follow the phone.</Text>
      </View>
    </View>
  );
}

function UpdateSection({ version, supported, enabled, latest, checking, message, onToggle, onCheck, onDownload }) {
  const { colors } = useTheme();
  const pocketLayout = usePocketLayout();
  const styles = useStyles();
  const size = latest?.size ? Math.round(latest.size / 1048576) + ' MB · ' : '';
  return (
    <View style={styles.section}>
      <SectionHeader title="App updates" />
      <View style={[pocketLayout.card, styles.list]}>
        <View style={styles.updateRow}>
          <View style={styles.grow}>
            <Text style={styles.rowTitle}>{supported ? 'Check for updates daily' : 'Version ' + (version ?? 'unknown')}</Text>
            <Text style={styles.body}>{supported
              ? 'Version ' + (version ?? 'unknown') + '. Asks GitHub once a day whether a newer version is out.'
              : 'Test builds are installed from a computer, so they do not check for updates.'}</Text>
          </View>
          {supported && <Switch accessibilityLabel="Check for updates daily" value={enabled} onValueChange={onToggle}
            trackColor={{ false: colors.switchOff, true: colors.switchOn }} thumbColor={enabled ? colors.action : colors.switchThumb} />}
        </View>
        {supported && latest && <ActionRow icon="download" label={'Download version ' + latest.version}
          description={size + 'Opens in your browser. Install it over this app and your records stay.'} onPress={onDownload} divided />}
        {supported && (
          <View style={[styles.updateFooter, styles.divider]}>
            {message ? <Text style={styles.body}>{message}</Text> : null}
            <TextAction icon="refresh" label={checking ? 'Checking…' : 'Check now'} onPress={checking ? undefined : onCheck} />
          </View>
        )}
      </View>
    </View>
  );
}

const formatTime = time => new Date(time).toLocaleString('en-MY');

function HelperSection({ mode, onMode, keySaved, keyEnding, onSaveKey, onRemoveKey, address, health, onTest, onSave }) {
  const { colors } = useTheme();
  const pocketLayout = usePocketLayout();
  const styles = useStyles();
  const [editing, setEditing] = useState(null); // 'key' | 'address' | null
  const [draft, setDraft] = useState('');
  const [error, setError] = useState(null);
  const open = (field, value) => { setDraft(value); setError(null); setEditing(field); };
  const close = () => { setDraft(''); setError(null); setEditing(null); };
  const save = async () => {
    const problem = await (editing === 'key' ? onSaveKey : onSave)(draft);
    setError(problem);
    if (!problem) close();
  };
  const direct = mode === 'direct';
  return (
    <View style={styles.section}>
      <SectionHeader title="AI helper" />
      <View style={[pocketLayout.card, styles.list, styles.helperCard]}>
        <Segments options={[['direct', 'Direct'], ['helper', 'USB helper']]} selected={mode} onSelect={value => { close(); onMode(value); }} />
        <Text style={styles.body}>
          {direct
            ? 'The app sends AI requests straight to ILMU using your key, stored encrypted on this phone. Works anywhere with internet.'
            : 'AI requests go to the helper server on your computer over USB, or to another https address.'}
        </Text>
        {editing ? (
          <>
            <TextInput accessibilityLabel={editing === 'key' ? 'ILMU API key' : 'AI helper address'} value={draft} onChangeText={setDraft}
              autoCapitalize="none" autoCorrect={false} secureTextEntry={editing === 'key'} keyboardType={editing === 'key' ? 'default' : 'url'}
              style={styles.input} placeholder={editing === 'key' ? 'Paste your ILMU API key' : 'http://127.0.0.1:4319'}
              placeholderTextColor={colors.systemHint} />
            {error && <Text style={[styles.body, styles.warn]}>{error}</Text>}
            <View style={styles.row}>
              <TextAction label="Save" onPress={save} />
              <TextAction label="Cancel" onPress={close} />
            </View>
          </>
        ) : direct ? (
          <>
            <Text style={styles.rowTitle}>ILMU key</Text>
            <Text style={styles.body}>{keySaved ? 'Saved on this phone · ends in ' + keyEnding : 'Not added yet'}</Text>
            <View style={styles.row}>
              {keySaved && <TextAction label="Test connection" icon="refresh" onPress={onTest} />}
              <TextAction label={keySaved ? 'Replace key' : 'Add key'} onPress={() => open('key', '')} />
              {keySaved && <TextAction label="Remove" onPress={() => Alert.alert('Remove ILMU key?',
                'The AI stops working in Direct mode until you add a key again.',
                [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: onRemoveKey }])} />}
            </View>
          </>
        ) : (
          <>
            <Text style={styles.rowTitle}>Helper address</Text>
            <Text style={styles.body} selectable>{address}</Text>
            <View style={styles.row}>
              <TextAction label="Test connection" icon="refresh" onPress={onTest} />
              <TextAction label="Change" onPress={() => open('address', address)} />
            </View>
          </>
        )}
        {health && !editing && (
          <Text accessibilityLiveRegion="polite" style={[styles.body, !health.ok && !health.checking && styles.warn]}>
            {health.message}
          </Text>
        )}
      </View>
    </View>
  );
}

// Transfer alerts name who received the money: your own name means a move between your
// accounts, anyone else means a payment.
function OwnNamesRow({ value, onSave }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const [draft, setDraft] = useState(null);
  return (
    <View style={[styles.sourceRow, styles.divider, styles.ownNames]}>
      <View style={styles.grow}>
        <Text style={styles.rowTitle}>Your name on transfers</Text>
        {draft == null ? (
          <>
            <Text style={styles.body}>{value
              ? value + '. Transfers to this name ask which of your accounts received the money; transfers to anyone else are payments.'
              : 'Add your name as banks print it, so transfers to other people become payments you can accept straight away.'}</Text>
            <TextAction label={value ? 'Change' : 'Add name'} onPress={() => setDraft(value ?? '')} />
          </>
        ) : (
          <>
            <TextInput accessibilityLabel="Your name on transfers" value={draft} onChangeText={setDraft} autoCapitalize="characters"
              autoCorrect={false} style={styles.input} placeholder="Your full name. Separate other spellings with commas."
              placeholderTextColor={colors.systemHint} />
            <View style={styles.row}>
              <TextAction label="Save" onPress={() => { onSave(draft); setDraft(null); }} />
              <TextAction label="Cancel" onPress={() => setDraft(null)} />
            </View>
          </>
        )}
      </View>
    </View>
  );
}

// ShopeePay shows no alert after paying a shop's QR, so its payments come from screenshots instead.
function ScreenshotRow({ status, onToggle }) {
  const { colors } = useTheme();
  const styles = useStyles();
  const blocked = status.enabled && status.access !== 'all';
  return (
    <View style={[styles.sourceRow, styles.divider, styles.screenshots]}>
      <View style={styles.grow}>
        <Text style={styles.rowTitle}>ShopeePay screenshots</Text>
        <Text style={styles.body}>After paying a shop, screenshot the ShopeePay page that shows the amount. It becomes a draft in your inbox. Android asks for access to all photos, but the app opens only screenshots named after ShopeePay or Shopee, and reads them on this phone.</Text>
        <Text style={styles.body}>No draft after a screenshot? Share the picture and choose ShopeePay receipt.</Text>
        {status.enabled && !blocked && status.lastReadAt > 0 && <Text style={styles.body}>Last payment read {formatTime(status.lastReadAt)}</Text>}
        {status.enabled && !blocked && status.unclearAt > 0 && (
          <Text style={[styles.body, styles.warn]}>Could not read the amount on {formatTime(status.unclearAt)}. Add that payment yourself.</Text>
        )}
        {blocked && (
          <>
            <Text style={[styles.body, styles.warn]}>Screenshots are not being read. Allow access to all photos.</Text>
            <TextAction label="Allow photos" onPress={() => onToggle(true)} />
          </>
        )}
      </View>
      <Switch accessibilityLabel="ShopeePay screenshot capture" value={status.enabled} onValueChange={onToggle}
        trackColor={{ false: colors.switchOff, true: colors.switchOn }} thumbColor={status.enabled ? colors.action : colors.switchThumb} />
    </View>
  );
}

export function captureHealth(capture, enabledCount) {
  if (!capture?.granted) return { label: 'Android permission needed', warn: true };
  if (capture.connected === false) return { label: 'Access granted, but Android is not sending alerts', warn: true };
  if (!enabledCount) return { label: 'No payment apps turned on', warn: true };
  return { label: 'Listening for payment alerts', warn: false };
}

export default function BudgetSettings({
  capture, captureError, aiCaptureError, onAiToggle, drafts, onToggle, onSettings, onReplay, onRefresh,
  onScreenshots, onReconnect, onBatterySettings, onAppInfo, onAutostart, onNotifications, helper,
  onInbox, ownNames, onOwnNames, onBackup, onRestore, recoveryDate, onRecover, onExportCsv, onImport, onSchedules, scheduleNote, update,
}) {
  const { colors, scheme } = useTheme();
  const pocketLayout = usePocketLayout();
  const styles = useStyles();
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const sources = Object.entries(paymentSources);
  const enabledCount = sources.filter(([source]) => capture?.sources?.[source]?.enabled).length;
  // Alerts, screenshots or both: each needs notifications and permission to run in the background.
  const capturing = capture?.granted || capture?.screenshots?.enabled;
  const lastSeen = Math.max(0, ...sources.map(([source]) =>
    capture?.sources?.[source]?.enabled ? capture.sources[source].lastSeenAt ?? 0 : 0));
  const health = captureHealth(capture, enabledCount);

  return (
    <ScrollView style={pocketLayout.screen} contentContainerStyle={[pocketLayout.content, pocketLayout.navClearance]}
      showsVerticalScrollIndicator={false}>
      <ScreenTitle>Settings</ScreenTitle>

      {(capture || captureError) && (
        <View style={styles.section}>
          {capture && (
            <>
              <View style={styles.captureCard}>
                <View style={styles.captureHeader}>
                  <View style={styles.captureIcon}><PocketIcon name="bell" color={colors.action} /></View>
                  <View style={styles.grow}>
                    <Text style={styles.featureTitle}>Automatic payment capture</Text>
                    <Text style={[styles.body, health.warn && styles.warn]}>{health.label}</Text>
                  </View>
                </View>
                <Text style={styles.body}>Turn supported payment alerts into drafts on this device. Review each draft before it enters your ledger.</Text>
                {capture.granted && enabledCount > 0 && (
                  <Text style={styles.body}>{lastSeen ? 'Last payment alert seen ' + formatTime(lastSeen) : 'No payment alerts seen yet.'}</Text>
                )}
                {capture.granted && capture.connected === false && (
                  <TextAction label="Reconnect alert reading" icon="refresh" onPress={onReconnect} />
                )}
                {!capture.granted && (
                  <Text style={styles.body}>If Android says the setting is restricted, open App info, tap ⋮ and choose Allow restricted settings, then try again.</Text>
                )}
                {!capture.granted && onAppInfo && <TextAction label="Open app info" onPress={onAppInfo} />}
                {capturing && capture.needsAutostart && (
                  <>
                    <Text style={styles.body}>On Xiaomi, Redmi and POCO phones, turn on Autostart for MyBudgetApp. Without it, payments may not be captured once the app is closed.</Text>
                    {onAutostart && <TextAction label="Autostart settings" onPress={onAutostart} />}
                  </>
                )}
                {capturing && capture.notificationsEnabled === false && onNotifications && (
                  <>
                    <Text style={styles.body}>Turn on notifications to get a tap-to-review alert for each payment the app captures.</Text>
                    <TextAction label="Turn on notifications" onPress={onNotifications} />
                  </>
                )}
                {capturing && capture.batteryUnrestricted === false && (
                  <>
                    <Text style={styles.body}>Battery saving can stop capture while the app is closed. Set MyBudgetApp to Unrestricted.</Text>
                    <TextAction label="Battery settings" onPress={onBatterySettings} />
                  </>
                )}
                <TouchableOpacity accessibilityRole="button" style={styles.permissionButton} onPress={onSettings}>
                  <Text style={styles.permissionText}>
                    {capture.granted ? 'Manage notification access' : 'Enable notification access'}
                  </Text>
                  <PocketIcon name="chevron" size={16} color={colors.action} />
                </TouchableOpacity>
              </View>
              <View style={[pocketLayout.card, styles.list]}>
                <ActionRow icon="receipt" label="Payment inbox"
                  description={drafts.length ? drafts.length + ' pending review' : 'No payments waiting for review'} onPress={onInbox} />
                <ActionRow icon="wallet" label="Payment apps" description={enabledCount + ' of ' + sources.length + ' enabled'}
                  expanded={sourcesOpen} onPress={() => setSourcesOpen(open => !open)} divided />
                {sourcesOpen && sources.map(([source, label]) => {
                  const status = capture.sources?.[source];
                  return (
                    <View key={source} style={[styles.sourceRow, styles.divider]}>
                      <View style={styles.grow}>
                        <Text style={styles.rowTitle}>{label}</Text>
                        {status?.enabled && status.lastSeenAt > 0 && (
                          <Text style={styles.body}>Last alert {formatTime(status.lastSeenAt)}</Text>
                        )}
                        {status?.enabled && status.unrecognizedAt > 0 && (
                          <Text style={styles.body}>Unmatched alert on {formatTime(status.unrecognizedAt)}</Text>
                        )}
                      </View>
                      <Switch accessibilityLabel={label + ' capture'} value={status?.enabled ?? false}
                        onValueChange={enabled => onToggle(source, enabled)}
                        trackColor={{ false: colors.switchOff, true: colors.switchOn }} thumbColor={status?.enabled ? colors.action : colors.switchThumb} />
                    </View>
                  );
                })}
                {capture.screenshots && onScreenshots && <ScreenshotRow status={capture.screenshots} onToggle={onScreenshots} />}
                {onOwnNames && <OwnNamesRow value={ownNames} onSave={onOwnNames} />}
                {typeof capture.aiEnabled === 'boolean' && <View style={[styles.sourceRow, styles.divider]}>
                  <View style={styles.grow}>
                    <Text style={styles.rowTitle}>AI for unfamiliar alerts</Text>
                    <Text style={styles.body}>Send transaction words and RM amounts from enabled apps to ILMU through the AI helper below. In Direct mode this happens as alerts arrive, even with the app closed. Review suggested payments and money received in your inbox.</Text>
                  </View>
                  <Switch accessibilityLabel="Use AI for unfamiliar bank alerts" value={capture.aiEnabled} onValueChange={onAiToggle}
                    {...(scheme === 'dark' && { trackColor: { false: colors.switchOff, true: colors.switchOn }, thumbColor: capture.aiEnabled ? colors.action : colors.switchThumb })} />
                </View>}
                {capture.aiEnabled && (aiCaptureError || capture.aiError || capture.aiQueued > 0) && (
                  <View style={styles.notice}>
                    <Text style={[styles.body, styles.warn]}>
                      {aiCaptureError || capture.aiError || 'Waiting for the AI'}
                      {capture.aiQueued > 0 ? ' · ' + capture.aiQueued + (capture.aiQueued === 1 ? ' alert' : ' alerts') + ' queued' : ''}
                    </Text>
                    <TextAction label="Retry queued alerts" icon="refresh" onPress={onRefresh} />
                  </View>
                )}
                {sourcesOpen && onReplay && <TextAction label="Replay synthetic TNG samples" onPress={onReplay} />}
              </View>
            </>
          )}
          {captureError && (
            <View style={[pocketLayout.card, styles.error]}>
              <Text style={styles.body}>Could not read the capture status.</Text>
              <TextAction label="Retry" icon="refresh" onPress={onRefresh} />
            </View>
          )}
        </View>
      )}

      {helper && <HelperSection {...helper} />}

      <View style={styles.section}>
        <SectionHeader title="Ledger" />
        <View style={[pocketLayout.card, styles.list]}>
          <ActionRow icon="calendar" label="Scheduled transactions" description={scheduleNote ?? 'Recurring bills, income and top-ups'} onPress={onSchedules} />
          <ActionRow icon="upload" label="Import transactions" description="Add records from a CSV, XML, or Excel export" onPress={onImport} divided />
        </View>
      </View>

      <View style={styles.section}>
        <SectionHeader title="Backups and exports" />
        <View style={[pocketLayout.card, styles.list]}>
          <ActionRow icon="download" label="Export backup" description="Save accounts, transactions and goals" onPress={onBackup} />
          <ActionRow icon="upload" label="Restore backup" description="Load a previously saved backup" onPress={onRestore} divided />
          {recoveryDate && <ActionRow icon="back" label="Undo last restore"
            description={'Recover the ledger saved on ' + new Date(recoveryDate).toLocaleString('en-MY', { dateStyle: 'medium', timeStyle: 'short' })}
            onPress={onRecover} divided />}
          <ActionRow icon="receipt" label="Export transactions as CSV" description="Open in Excel or Sheets" onPress={onExportCsv} divided />
        </View>
      </View>

      <AppearanceSection />

      {update && <UpdateSection {...update} />}

      <Text style={styles.footer}>Android also backs up your budget to your Google account and restores it when you reinstall the app or set up a new phone (turn on Backup by Google in Android settings). Your ILMU key is not included. Export a backup to keep a copy you can restore any time.</Text>
      <View style={styles.credits}><TextAction label="Icon licenses" onPress={() => Alert.alert('Icon licenses', lucideLicense)} /></View>
    </ScrollView>
  );
}

const useStyles = themedStyles(colors => ({
  section: { gap: 10 },
  list: { paddingHorizontal: 14 },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 62, paddingVertical: 10 },
  actionIcon: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.well },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  grow: { flex: 1, gap: 3 },
  rowTitle: { color: colors.ink, fontWeight: '700', fontSize: 15 },
  body: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  featureTitle: { color: colors.action, fontWeight: '800', fontSize: 20 },
  captureCard: { backgroundColor: colors.feature, borderRadius: 24, padding: 16, gap: 12 },
  captureHeader: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  captureIcon: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.raised },
  permissionButton: { minHeight: 44, borderRadius: 12, backgroundColor: colors.raised, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', paddingHorizontal: 12, gap: 8 },
  permissionText: { flex: 1, color: colors.action, fontWeight: '700', fontSize: 14 },
  sourceRow: { flexDirection: 'row', alignItems: 'center', minHeight: 49, paddingLeft: 12, paddingVertical: 4, gap: 8 },
  ownNames: { paddingRight: 12, paddingVertical: 10 },
  screenshots: { paddingVertical: 10 },
  error: { padding: 14, gap: 4 },
  warn: { color: colors.warn },
  helperCard: { paddingVertical: 14, gap: 6 },
  row: { flexDirection: 'row', gap: 16, flexWrap: 'wrap' },
  segment: { flexDirection: 'row', backgroundColor: colors.paper, borderRadius: 12, padding: 3, gap: 3 },
  segmentItem: { flex: 1, minHeight: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  segmentActive: { backgroundColor: colors.raised },
  segmentText: { color: colors.muted, fontWeight: '700', fontSize: 14, textAlign: 'center' },
  segmentTextActive: { color: colors.action },
  input: { minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12,
    color: colors.ink, backgroundColor: colors.surface, fontSize: 14 },
  updateRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 62, paddingVertical: 10 },
  updateFooter: { paddingVertical: 8, gap: 2 },
  notice: { paddingLeft: 12, paddingVertical: 8, gap: 2, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  footer: { textAlign: 'center', color: colors.muted, fontSize: 12, marginTop: 4 },
  credits: { alignItems: 'center' },
}));
