import React, { useState } from 'react';
import { Alert, ScrollView, StyleSheet, Switch, TouchableOpacity, View } from 'react-native';
import { lucideLicense } from '../assets/lucide-license';
import { paymentSources } from '../lib/budget-store';
import { Text } from './PocketText';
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

export default function BudgetSettings({
  capture, captureError, aiCaptureError, onAiToggle, drafts, onToggle, onSettings, onReplay, onRefresh,
  onInbox, onBackup, onRestore, onExportCsv, onImport, onSchedules,
}) {
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const sources = Object.entries(paymentSources);
  const enabledCount = sources.filter(([source]) => capture?.sources?.[source]?.enabled).length;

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
                    <Text style={styles.body}>
                      {capture.granted ? 'Notification access enabled' : 'Android permission needed'}
                    </Text>
                  </View>
                </View>
                <Text style={styles.body}>Turn supported payment alerts into drafts on this device. Review each draft before it enters your ledger.</Text>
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
                        {status?.enabled && status.unrecognizedAt > 0 && (
                          <Text style={styles.body}>Unmatched alert on {new Date(status.unrecognizedAt).toLocaleString('en-MY')}</Text>
                        )}
                      </View>
                      <Switch accessibilityLabel={label + ' capture'} value={status?.enabled ?? false}
                        onValueChange={enabled => onToggle(source, enabled)}
                        trackColor={{ false: '#D8CBBD', true: '#8FBAB1' }} thumbColor={status?.enabled ? pocket.action : pocket.white} />
                    </View>
                  );
                })}
                {typeof capture.aiEnabled === 'boolean' && <View style={[styles.sourceRow, styles.divider]}>
                  <View style={styles.grow}>
                    <Text style={styles.rowTitle}>AI for unfamiliar alerts</Text>
                    <Text style={styles.body}>Send transaction words and RM amounts from enabled apps to ILMU through your connected helper. Review suggested payments and money received in your inbox.</Text>
                  </View>
                  <Switch accessibilityLabel="Use AI for unfamiliar bank alerts" value={capture.aiEnabled} onValueChange={onAiToggle} />
                </View>}
                {aiCaptureError && <TextAction label="AI unavailable · retry queued alerts" onPress={onRefresh} />}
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

      <View style={styles.section}>
        <SectionHeader title="Ledger" />
        <View style={[pocketLayout.card, styles.list]}>
          <ActionRow icon="calendar" label="Scheduled transactions" description="Recurring bills, income and top-ups" onPress={onSchedules} />
          <ActionRow icon="upload" label="Import transactions" description="Add records from a CSV, XML, or Excel export" onPress={onImport} divided />
        </View>
      </View>

      <View style={styles.section}>
        <SectionHeader title="Backups and exports" />
        <View style={[pocketLayout.card, styles.list]}>
          <ActionRow icon="download" label="Export backup" description="Save accounts, transactions and goals" onPress={onBackup} />
          <ActionRow icon="upload" label="Restore backup" description="Load a previously saved backup" onPress={onRestore} divided />
          <ActionRow icon="receipt" label="Export transactions as CSV" description="Open in Excel or Sheets" onPress={onExportCsv} divided />
        </View>
      </View>

      <Text style={styles.footer}>Budget records stay on this device unless you share an export.</Text>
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
  error: { padding: 14, gap: 4 },
  footer: { textAlign: 'center', color: pocket.muted, fontSize: 12, marginTop: 4 },
  credits: { alignItems: 'center' },
});
