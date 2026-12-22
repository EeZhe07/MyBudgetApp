import React, { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Switch, TouchableOpacity, View } from 'react-native';
import { lucideLicense } from '../assets/lucide-license';
import { paymentSources } from '../lib/budget-store';
import { Text, TextInput } from './PocketText';
import { ScreenTitle, PocketIcon, SectionHeader, TextAction, pocket, pocketLayout } from './budgetUi';

function ActionRow({ icon, label, description, onPress, divided, expanded }) {
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityState={expanded == null ? undefined : { expanded }}
      onPress={onPress} style={[styles.actionRow, divided && styles.divider]}>
      <View style={styles.actionIcon}><PocketIcon name={icon} size={18} color={pocket.action} /></View>
      <View style={styles.grow}>
        <Text style={styles.rowTitle}>{label}</Text>
        {description && <Text style={styles.body}>{description}</Text>}
      </View>
      <PocketIcon name={expanded ? 'down' : 'chevron'} size={16} color={pocket.muted} />
    </TouchableOpacity>
  );
}

function UpdateSection({ version, supported, enabled, latest, checking, message, onToggle, onCheck, onDownload }) {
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
            trackColor={{ false: '#D8CBBD', true: '#8FBAB1' }} thumbColor={enabled ? pocket.action : pocket.white} />}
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
        <View style={styles.segment} accessibilityRole="radiogroup">
          {[['direct', 'Direct'], ['helper', 'USB helper']].map(([value, label]) => (
            <TouchableOpacity key={value} accessibilityRole="radio" accessibilityState={{ checked: mode === value }}
              onPress={() => { close(); onMode(value); }} style={[styles.segmentItem, mode === value && styles.segmentActive]}>
              <Text style={[styles.segmentText, mode === value && styles.segmentTextActive]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <Text style={styles.body}>
          {direct
            ? 'The app sends AI requests straight to ILMU using your key, stored encrypted on this phone. Works anywhere with internet.'
            : 'AI requests go to the helper server on your computer over USB, or to another https address.'}
        </Text>
        {editing ? (
          <>
            <TextInput accessibilityLabel={editing === 'key' ? 'ILMU API key' : 'AI helper address'} value={draft} onChangeText={setDraft}
              autoCapitalize="none" autoCorrect={false} secureTextEntry={editing === 'key'} keyboardType={editing === 'key' ? 'default' : 'url'}
              style={styles.input} placeholder={editing === 'key' ? 'Paste your ILMU API key' : 'http://127.0.0.1:4319'} />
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
              autoCorrect={false} style={styles.input} placeholder="Your full name. Separate other spellings with commas." />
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

export function captureHealth(capture, enabledCount) {
  if (!capture?.granted) return { label: 'Android permission needed', warn: true };
  if (capture.connected === false) return { label: 'Access granted, but Android is not sending alerts', warn: true };
  if (!enabledCount) return { label: 'No payment apps turned on', warn: true };
  return { label: 'Listening for payment alerts', warn: false };
}

export default function BudgetSettings({
  capture, captureError, aiCaptureError, onAiToggle, drafts, onToggle, onSettings, onReplay, onRefresh,
  onReconnect, onBatterySettings, onAppInfo, onAutostart, onNotifications, helper,
  onInbox, ownNames, onOwnNames, onBackup, onRestore, recoveryDate, onRecover, onExportCsv, onImport, onSchedules, scheduleNote, update,
}) {
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const sources = Object.entries(paymentSources);
  const enabledCount = sources.filter(([source]) => capture?.sources?.[source]?.enabled).length;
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
                  <View style={styles.captureIcon}><PocketIcon name="bell" color={pocket.action} /></View>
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
                {capture.granted && capture.needsAutostart && (
                  <>
                    <Text style={styles.body}>On Xiaomi, Redmi and POCO phones, turn on Autostart for MyBudgetApp. Without it, alerts stop reaching the app once it is closed.</Text>
                    {onAutostart && <TextAction label="Autostart settings" onPress={onAutostart} />}
                  </>
                )}
                {capture.granted && capture.notificationsEnabled === false && onNotifications && (
                  <>
                    <Text style={styles.body}>Turn on notifications to get a tap-to-review alert for each payment the app captures.</Text>
                    <TextAction label="Turn on notifications" onPress={onNotifications} />
                  </>
                )}
                {capture.granted && capture.batteryUnrestricted === false && (
                  <>
                    <Text style={styles.body}>Battery saving can stop capture while the app is closed. Set MyBudgetApp to Unrestricted.</Text>
                    <TextAction label="Battery settings" onPress={onBatterySettings} />
                  </>
                )}
                <TouchableOpacity accessibilityRole="button" style={styles.permissionButton} onPress={onSettings}>
                  <Text style={styles.permissionText}>
                    {capture.granted ? 'Manage notification access' : 'Enable notification access'}
                  </Text>
                  <PocketIcon name="chevron" size={16} color={pocket.action} />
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
                        trackColor={{ false: '#D8CBBD', true: '#8FBAB1' }} thumbColor={status?.enabled ? pocket.action : pocket.white} />
                    </View>
                  );
                })}
                {onOwnNames && <OwnNamesRow value={ownNames} onSave={onOwnNames} />}
                {typeof capture.aiEnabled === 'boolean' && <View style={[styles.sourceRow, styles.divider]}>
                  <View style={styles.grow}>
                    <Text style={styles.rowTitle}>AI for unfamiliar alerts</Text>
                    <Text style={styles.body}>Send transaction words and RM amounts from enabled apps to ILMU through the AI helper below. In Direct mode this happens as alerts arrive, even with the app closed. Review suggested payments and money received in your inbox.</Text>
                  </View>
                  <Switch accessibilityLabel="Use AI for unfamiliar bank alerts" value={capture.aiEnabled} onValueChange={onAiToggle} />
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

      {update && <UpdateSection {...update} />}

      <Text style={styles.footer}>Android also backs up your budget to your Google account and restores it when you reinstall the app or set up a new phone (turn on Backup by Google in Android settings). Your ILMU key is not included. Export a backup to keep a copy you can restore any time.</Text>
      <View style={styles.credits}><TextAction label="Icon licenses" onPress={() => Alert.alert('Icon licenses', lucideLicense)} /></View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  section: { gap: 10 },
  list: { paddingHorizontal: 14 },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 62, paddingVertical: 10 },
  actionIcon: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: pocket.paper },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: pocket.line },
  grow: { flex: 1, gap: 3 },
  rowTitle: { color: pocket.ink, fontWeight: '700', fontSize: 15 },
  body: { color: pocket.muted, fontSize: 13, lineHeight: 18 },
  featureTitle: { color: pocket.action, fontWeight: '800', fontSize: 20 },
  captureCard: { backgroundColor: pocket.mint, borderRadius: 24, padding: 16, gap: 12 },
  captureHeader: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  captureIcon: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: pocket.white },
  permissionButton: { minHeight: 44, borderRadius: 12, backgroundColor: pocket.white, flexDirection: 'row', alignItems: 'center',
    justifyContent: 'space-between', paddingHorizontal: 12, gap: 8 },
  permissionText: { flex: 1, color: pocket.action, fontWeight: '700', fontSize: 14 },
  sourceRow: { flexDirection: 'row', alignItems: 'center', minHeight: 49, paddingLeft: 12, paddingVertical: 4, gap: 8 },
  ownNames: { paddingRight: 12, paddingVertical: 10 },
  error: { padding: 14, gap: 4 },
  warn: { color: '#A4462F' },
  helperCard: { paddingVertical: 14, gap: 6 },
  row: { flexDirection: 'row', gap: 16, flexWrap: 'wrap' },
  segment: { flexDirection: 'row', backgroundColor: pocket.paper, borderRadius: 12, padding: 3, gap: 3 },
  segmentItem: { flex: 1, minHeight: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  segmentActive: { backgroundColor: pocket.white },
  segmentText: { color: pocket.muted, fontWeight: '700', fontSize: 14 },
  segmentTextActive: { color: pocket.action },
  input: { minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: pocket.line, paddingHorizontal: 12,
    color: pocket.ink, backgroundColor: pocket.white, fontSize: 14 },
  updateRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 62, paddingVertical: 10 },
  updateFooter: { paddingVertical: 8, gap: 2 },
  notice: { paddingLeft: 12, paddingVertical: 8, gap: 2, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: pocket.line },
  footer: { textAlign: 'center', color: pocket.muted, fontSize: 12, marginTop: 4 },
  credits: { alignItems: 'center' },
});
